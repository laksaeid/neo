import { NextRequest } from "next/server";
import { errEnvelope, okEnvelope } from "@/lib/api-envelope";
import { prisma } from "@/lib/prisma";
import { recordAndCheckActiveIp } from "@/lib/redis";
import {
  buildSessionPayload,
  checkSubUserEligible,
  extractBearerToken,
  extractClientIp,
  notifyRelayKick,
} from "@/lib/sub-user-service";
import { getOrCreateSystemConfig } from "@/lib/sync-service";

export const dynamic = "force-dynamic";

const MAX_DELTA_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB cap per heartbeat

function sanitizeDelta(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return 0;
  }
  return Math.min(MAX_DELTA_BYTES, Math.floor(raw));
}

export async function POST(req: NextRequest) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      return errEnvelope(1337, "Missing session authorization token");
    }

    const session = await prisma.userSession.findUnique({
      where: { sessionAuthHash: token },
      include: { user: true },
    });
    if (!session || session.revokedAt !== null) {
      return errEnvelope(
        702,
        "سشن شما منقضی یا لغو شده است. / Session revoked or expired.",
      );
    }

    const eligible = checkSubUserEligible(session.user);
    if (!eligible.ok) {
      return errEnvelope(eligible.errorCode, eligible.errorMessage);
    }

    const clientIp = extractClientIp(req);
    if (clientIp !== "unknown") {
      const ipCheck = await recordAndCheckActiveIp(
        session.user.id,
        clientIp,
        session.user.maxDevices,
        60,
      );
      if (!ipCheck.allowed) {
        return errEnvelope(
          1350,
          "حداکثر تعداد دستگاه مجاز برای این اکانت پر شده است. / Maximum device limit reached.",
        );
      }
    }

    const body = (await req.json().catch(() => ({}))) as {
      rx_bytes_delta?: number;
      tx_bytes_delta?: number;
      bytes_delta?: number;
    };

    const rxDelta = sanitizeDelta(body.rx_bytes_delta);
    const txDelta = sanitizeDelta(body.tx_bytes_delta);
    const totalDelta =
      typeof body.bytes_delta === "number"
        ? sanitizeDelta(body.bytes_delta)
        : Math.min(MAX_DELTA_BYTES, rxDelta + txDelta);

    const [config, updatedSession] = await Promise.all([
      getOrCreateSystemConfig(),
      prisma.userSession.update({
        where: { id: session.id },
        data: {
          lastSeenAt: new Date(),
          ...(clientIp !== "unknown" ? { lastIp: clientIp } : {}),
        },
      }),
    ]);

    // In "relay" mode, usage is metered authoritatively by /api/internal/relay/usage
    let userRecord = session.user;
    if (config.dataPlaneMode === "direct" && totalDelta > 0) {
      userRecord = await prisma.user.update({
        where: { id: session.user.id },
        data: { trafficUsed: { increment: BigInt(totalDelta) } },
      });

      const afterCheck = checkSubUserEligible(userRecord);
      if (!afterCheck.ok) {
        void notifyRelayKick({ sessionIds: [session.id] });
        return errEnvelope(afterCheck.errorCode, afterCheck.errorMessage);
      }
    }

    const activeDevices = await prisma.userSession.count({
      where: { userId: userRecord.id, revokedAt: null },
    });

    return okEnvelope(
      buildSessionPayload(userRecord, updatedSession, config, activeDevices),
    );
  } catch (err) {
    console.error("[POST /Session/usage] error:", err);
    return errEnvelope(500, "Failed updating session usage");
  }
}
