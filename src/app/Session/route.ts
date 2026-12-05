import { NextRequest } from "next/server";
import { errEnvelope, okEnvelope } from "@/lib/api-envelope";
import { encryptSecret, randomHex } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { consumeCachedAuthToken, recordAndCheckActiveIp } from "@/lib/redis";
import {
  buildSessionPayload,
  checkSubUserEligible,
  extractBearerToken,
  extractClientIp,
  findSubUserByLogin,
  notifyRelayKick,
} from "@/lib/sub-user-service";
import { getOrCreateSystemConfig } from "@/lib/sync-service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      username?: string;
      password?: string;
      secure_token?: string;
    };

    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";
    const secureToken =
      typeof body.secure_token === "string" ? body.secure_token.trim() : "";

    if (!secureToken) {
      return errEnvelope(1337, "Missing secure_token");
    }

    const authTokenRow = await prisma.authToken.findUnique({
      where: { token: secureToken },
    });
    if (
      !authTokenRow ||
      authTokenRow.consumedAt !== null ||
      authTokenRow.expiresAt.getTime() <= Date.now()
    ) {
      return errEnvelope(701, "توکن موقت منقضی یا نامعتبر است. / Expired auth token.");
    }

    const user = await findSubUserByLogin(username, password);
    if (!user || user.id !== authTokenRow.userId) {
      return errEnvelope(1338, "نام کاربری یا رمز عبور اشتباه است. / Invalid credentials.");
    }

    const eligible = checkSubUserEligible(user);
    if (!eligible.ok) {
      return errEnvelope(eligible.errorCode, eligible.errorMessage);
    }

    await prisma.authToken.update({
      where: { token: secureToken },
      data: { consumedAt: new Date() },
    });
    await consumeCachedAuthToken(secureToken);

    const config = await getOrCreateSystemConfig();
    const activeSessions = await prisma.userSession.findMany({
      where: { userId: user.id, revokedAt: null },
      orderBy: { createdAt: "asc" },
    });

    if (user.maxDevices > 0 && activeSessions.length >= user.maxDevices) {
      if (config.maxDevicesPolicy === "evict_oldest") {
        const overflowCount = activeSessions.length - user.maxDevices + 1;
        const toRevoke = activeSessions.slice(0, overflowCount).map((s) => s.id);
        await prisma.userSession.updateMany({
          where: { id: { in: toRevoke } },
          data: { revokedAt: new Date() },
        });
        void notifyRelayKick({ sessionIds: toRevoke });
      } else {
        return errEnvelope(
          1350,
          "حداکثر تعداد دستگاه مجاز برای این اکانت پر شده است. / Maximum device limit reached.",
        );
      }
    }

    const sessionAuthHash = `sess_${randomHex(24)}`;
    const tunnelUsername = `u_${user.id.slice(-8)}_${randomHex(6)}`;
    const tunnelPassword = randomHex(18);
    const clientIp = extractClientIp(req);
    const userAgent = req.headers.get("user-agent") || null;

    const session = await prisma.userSession.create({
      data: {
        userId: user.id,
        sessionAuthHash,
        tunnelUsername,
        tunnelPasswordEnc: encryptSecret(tunnelPassword),
        lastIp: clientIp,
        userAgent,
      },
    });

    const activeDevices = await prisma.userSession.count({
      where: { userId: user.id, revokedAt: null },
    });

    return okEnvelope(buildSessionPayload(user, session, config, activeDevices));
  } catch (err) {
    console.error("[POST /Session] error:", err);
    return errEnvelope(500, "Failed creating session");
  }
}

export async function GET(req: NextRequest) {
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
      await recordAndCheckActiveIp(session.user.id, clientIp, session.user.maxDevices, 60);
    }

    const updatedSession = await prisma.userSession.update({
      where: { id: session.id },
      data: {
        lastSeenAt: new Date(),
        ...(clientIp !== "unknown" ? { lastIp: clientIp } : {}),
      },
    });

    const [config, activeDevices] = await Promise.all([
      getOrCreateSystemConfig(),
      prisma.userSession.count({
        where: { userId: session.user.id, revokedAt: null },
      }),
    ]);
    return okEnvelope(
      buildSessionPayload(session.user, updatedSession, config, activeDevices),
    );
  } catch (err) {
    console.error("[GET /Session] error:", err);
    return errEnvelope(500, "Failed reading session status");
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      return errEnvelope(1337, "Missing session authorization token");
    }

    const session = await prisma.userSession.findUnique({
      where: { sessionAuthHash: token },
    });
    if (session && !session.revokedAt) {
      await prisma.userSession.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
      void notifyRelayKick({ sessionIds: [session.id] });
    }

    return okEnvelope({});
  } catch (err) {
    console.error("[DELETE /Session] error:", err);
    return errEnvelope(500, "Failed logging out session");
  }
}
