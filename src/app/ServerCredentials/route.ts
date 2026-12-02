import { NextRequest } from "next/server";
import { errEnvelope, okEnvelope } from "@/lib/api-envelope";
import { decryptSecret } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { checkSubUserEligible, extractBearerToken } from "@/lib/sub-user-service";
import { getOrCreateSystemConfig } from "@/lib/sync-service";

export const dynamic = "force-dynamic";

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

    const config = await getOrCreateSystemConfig();

    let plainUsername: string;
    let plainPassword: string;

    if (config.dataPlaneMode === "direct") {
      const upstream = await prisma.upstreamAccount.findFirst({
        where: {
          status: 1,
          proxyUsernameEnc: { not: null },
          proxyPasswordEnc: { not: null },
        },
        orderBy: { lastSyncedAt: "desc" },
      });
      if (!upstream?.proxyUsernameEnc || !upstream?.proxyPasswordEnc) {
        return errEnvelope(
          503,
          "هیچ اکانت اصلی فعالی با اطلاعات پروکسی یافت نشد. / No active upstream proxy credentials available.",
        );
      }
      plainUsername = decryptSecret(upstream.proxyUsernameEnc);
      plainPassword = decryptSecret(upstream.proxyPasswordEnc);
    } else {
      plainUsername = session.tunnelUsername;
      plainPassword = decryptSecret(session.tunnelPasswordEnc);
    }

    return okEnvelope({
      username: Buffer.from(plainUsername, "utf8").toString("base64"),
      password: Buffer.from(plainPassword, "utf8").toString("base64"),
    });
  } catch (err) {
    console.error("[GET /ServerCredentials] error:", err);
    return errEnvelope(500, "Failed fetching server credentials");
  }
}
