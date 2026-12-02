import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { encryptSecret } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { syncUpstreamAccount } from "@/lib/sync-service";
import {
  upstreamAuthToken,
  upstreamGetSessionStatus,
  upstreamLoginSession,
} from "@/lib/windscribe-upstream";

export const dynamic = "force-dynamic";

const createSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("login"),
    label: z.string().min(1).max(80),
    username: z.string().min(1),
    password: z.string().min(1),
    twoFa: z.string().optional(),
  }),
  z.object({
    mode: z.literal("session_hash"),
    label: z.string().min(1).max(80),
    sessionAuthHash: z.string().min(8),
  }),
]);

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const accounts = await prisma.upstreamAccount.findMany({
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { nodes: true } } },
  });

  return NextResponse.json({
    accounts: accounts.map((a) => ({
      id: a.id,
      label: a.label,
      username: a.username,
      locHash: a.locHash,
      locRev: a.locRev,
      isPremium: a.isPremium,
      workingApi: a.workingApi,
      status: a.status,
      lastError: a.lastError,
      lastSyncedAt: a.lastSyncedAt,
      hasProxyCreds: Boolean(a.proxyUsernameEnc && a.proxyPasswordEnc),
      nodesCount: a._count.nodes,
      createdAt: a.createdAt,
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const raw = await req.json();
    const parsed = createSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid input" },
        { status: 400 },
      );
    }

    if (parsed.data.mode === "session_hash") {
      const hash = parsed.data.sessionAuthHash.trim();
      const sess = await upstreamGetSessionStatus(hash);
      const account = await prisma.upstreamAccount.create({
        data: {
          label: parsed.data.label.trim(),
          username: sess.username || "master_hash",
          sessionAuthHashEnc: encryptSecret(hash),
          locHash: sess.loc_hash || "v1_initial",
          locRev: sess.loc_rev ?? 1,
          isPremium: (sess.is_premium ?? 0) === 1,
          alcJson: sess.alc ?? [],
          workingApi: sess.working_api ?? null,
          status: 1,
        },
      });
      const syncRes = await syncUpstreamAccount(account.id);
      return NextResponse.json({
        requiresCaptcha: false,
        accountId: account.id,
        syncedNodes: syncRes.syncedNodes,
      });
    }

    const { label, username, password, twoFa } = parsed.data;
    const { data: tokenData, workingApi } = await upstreamAuthToken(
      username.trim(),
      password,
    );

    if (tokenData.captcha?.background && tokenData.captcha?.slider && tokenData.token) {
      return NextResponse.json({
        requiresCaptcha: true,
        secureToken: tokenData.token,
        captcha: tokenData.captcha,
        workingApi,
      });
    }

    if (!tokenData.token) {
      return NextResponse.json(
        { error: "Upstream Windscribe did not return an auth token" },
        { status: 502 },
      );
    }

    const sess = await upstreamLoginSession({
      username: username.trim(),
      password,
      secureToken: tokenData.token,
      twoFa,
      preferredDomain: workingApi,
    });

    if (!sess.session_auth_hash) {
      return NextResponse.json(
        { error: "Windscribe session_auth_hash missing from response" },
        { status: 502 },
      );
    }

    const account = await prisma.upstreamAccount.create({
      data: {
        label: label.trim(),
        username: sess.username || username.trim(),
        sessionAuthHashEnc: encryptSecret(sess.session_auth_hash),
        locHash: sess.loc_hash || "v1_initial",
        locRev: sess.loc_rev ?? 1,
        isPremium: (sess.is_premium ?? 0) === 1,
        alcJson: sess.alc ?? [],
        workingApi: sess.working_api ?? workingApi,
        status: 1,
      },
    });
    const syncRes = await syncUpstreamAccount(account.id);
    return NextResponse.json({
      requiresCaptcha: false,
      accountId: account.id,
      syncedNodes: syncRes.syncedNodes,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
