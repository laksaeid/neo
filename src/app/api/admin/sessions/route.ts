import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { getActiveIpsForUser } from "@/lib/redis";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const includeRevoked = req.nextUrl.searchParams.get("includeRevoked") === "1";

  const sessions = await prisma.userSession.findMany({
    where: includeRevoked ? undefined : { revokedAt: null },
    orderBy: { lastSeenAt: "desc" },
    take: 200,
    include: {
      user: {
        select: { id: true, username: true, maxDevices: true, status: true },
      },
    },
  });

  const ipCache = new Map<string, string[]>();
  const enriched = await Promise.all(
    sessions.map(async (s) => {
      let ips = ipCache.get(s.userId);
      if (!ips) {
        ips = await getActiveIpsForUser(s.userId);
        ipCache.set(s.userId, ips);
      }
      return {
        id: s.id,
        userId: s.userId,
        username: s.user.username,
        maxDevices: s.user.maxDevices,
        userStatus: s.user.status,
        tunnelUsername: s.tunnelUsername,
        lastIp: s.lastIp,
        userAgent: s.userAgent,
        onlineIps: ips,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        revokedAt: s.revokedAt,
      };
    }),
  );

  return NextResponse.json({ sessions: enriched });
}
