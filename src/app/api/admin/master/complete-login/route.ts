import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { encryptSecret } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { syncUpstreamAccount } from "@/lib/sync-service";
import { upstreamLoginSession } from "@/lib/windscribe-upstream";

export const dynamic = "force-dynamic";

const completeSchema = z.object({
  label: z.string().min(1).max(80),
  username: z.string().min(1),
  password: z.string().min(1),
  secureToken: z.string().min(1),
  twoFa: z.string().optional(),
  captchaSolution: z.number().int(),
  captchaTrail: z.object({
    x: z.array(z.number()),
    y: z.array(z.number()),
  }),
  workingApi: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const raw = await req.json();
    const parsed = completeSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid payload" },
        { status: 400 },
      );
    }

    const d = parsed.data;
    const sess = await upstreamLoginSession({
      username: d.username.trim(),
      password: d.password,
      secureToken: d.secureToken,
      twoFa: d.twoFa,
      captchaSolution: d.captchaSolution,
      captchaTrail: d.captchaTrail,
      preferredDomain: d.workingApi,
    });

    if (!sess.session_auth_hash) {
      return NextResponse.json(
        { error: "Windscribe session_auth_hash missing" },
        { status: 502 },
      );
    }

    const account = await prisma.upstreamAccount.create({
      data: {
        label: d.label.trim(),
        username: sess.username || d.username.trim(),
        sessionAuthHashEnc: encryptSecret(sess.session_auth_hash),
        locHash: sess.loc_hash || "v1_initial",
        locRev: sess.loc_rev ?? 1,
        isPremium: (sess.is_premium ?? 0) === 1,
        alcJson: sess.alc ?? [],
        workingApi: sess.working_api ?? d.workingApi ?? null,
        status: 1,
      },
    });

    const syncRes = await syncUpstreamAccount(account.id);
    return NextResponse.json({
      accountId: account.id,
      syncedNodes: syncRes.syncedNodes,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
