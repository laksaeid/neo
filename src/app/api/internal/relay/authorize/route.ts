import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { decryptSecret } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { recordAndCheckActiveIp } from "@/lib/redis";
import { checkSubUserEligible } from "@/lib/sub-user-service";

export const dynamic = "force-dynamic";

const authSchema = z.object({
  tunnelUsername: z.string().min(1),
  tunnelPassword: z.string().min(1),
  relayHostname: z.string().min(1),
  clientIp: z.string().optional().default("unknown"),
});

function verifyRelaySecret(req: NextRequest): boolean {
  const expected = process.env.RELAY_SHARED_SECRET?.trim();
  const provided = req.headers.get("x-relay-secret")?.trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!verifyRelaySecret(req)) {
    return NextResponse.json({ allowed: false, reason: "Unauthorized" }, { status: 401 });
  }

  try {
    const raw = await req.json();
    const parsed = authSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { allowed: false, code: 400, reason: "Invalid authorization payload" },
        { status: 400 },
      );
    }

    const { tunnelUsername, tunnelPassword, relayHostname, clientIp } = parsed.data;

    const session = await prisma.userSession.findUnique({
      where: { tunnelUsername },
      include: { user: true },
    });

    if (!session || session.revokedAt !== null) {
      return NextResponse.json({
        allowed: false,
        code: 407,
        reason: "Session is invalid or revoked",
      });
    }

    const expectedPass = decryptSecret(session.tunnelPasswordEnc);
    const a = Buffer.from(expectedPass, "utf8");
    const b = Buffer.from(tunnelPassword, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return NextResponse.json({
        allowed: false,
        code: 407,
        reason: "Invalid tunnel credentials",
      });
    }

    const eligible = checkSubUserEligible(session.user);
    if (!eligible.ok) {
      return NextResponse.json({
        allowed: false,
        code: 403,
        reason: eligible.errorMessage,
      });
    }

    const ipCheck = await recordAndCheckActiveIp(
      session.user.id,
      clientIp,
      session.user.maxDevices,
      60,
    );
    if (!ipCheck.allowed) {
      return NextResponse.json({
        allowed: false,
        code: 403,
        reason: "Maximum concurrent devices/IPs reached",
      });
    }

    const cleanRelay = relayHostname.trim().toLowerCase();
    const node = await prisma.upstreamNode.findFirst({
      where: {
        relayHostname: cleanRelay,
        enabled: true,
      },
      include: {
        upstreamAccount: true,
      },
    });

    if (!node) {
      return NextResponse.json({
        allowed: false,
        code: 404,
        reason: `Relay node '${cleanRelay}' not found or disabled`,
      });
    }

    let upstreamAccount =
      node.upstreamAccount.status === 1 &&
      node.upstreamAccount.proxyUsernameEnc &&
      node.upstreamAccount.proxyPasswordEnc
        ? node.upstreamAccount
        : null;

    if (!upstreamAccount) {
      upstreamAccount = await prisma.upstreamAccount.findFirst({
        where: {
          status: 1,
          proxyUsernameEnc: { not: null },
          proxyPasswordEnc: { not: null },
        },
        orderBy: { lastSyncedAt: "desc" },
      });
    }

    if (!upstreamAccount?.proxyUsernameEnc || !upstreamAccount?.proxyPasswordEnc) {
      return NextResponse.json({
        allowed: false,
        code: 503,
        reason: "No healthy upstream master account available",
      });
    }

    const upstreamUsername = decryptSecret(upstreamAccount.proxyUsernameEnc);
    const upstreamPassword = decryptSecret(upstreamAccount.proxyPasswordEnc);

    // Update lastSeenAt / lastIp in background if > 15s stale
    if (Date.now() - session.lastSeenAt.getTime() > 15_000 || session.lastIp !== clientIp) {
      void prisma.userSession
        .update({
          where: { id: session.id },
          data: {
            lastSeenAt: new Date(),
            ...(clientIp !== "unknown" ? { lastIp: clientIp } : {}),
          },
        })
        .catch(() => {});
    }

    return NextResponse.json({
      allowed: true,
      sessionId: session.id,
      userId: session.user.id,
      upstreamHostname: node.upstreamHostname,
      upstreamPort: 443,
      upstreamUsername,
      upstreamPassword,
    });
  } catch (err) {
    console.error("[internal/relay/authorize] error:", err);
    return NextResponse.json(
      { allowed: false, code: 500, reason: "Internal error" },
      { status: 500 },
    );
  }
}
