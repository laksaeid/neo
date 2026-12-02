import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { getOrCreateSystemConfig } from "@/lib/sync-service";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const [
    config,
    totalUsers,
    activeUsers,
    activeSessionsCount,
    trafficAgg,
    masterAccounts,
    enabledNodesCount,
    totalNodesCount,
    recentSessions,
  ] = await Promise.all([
    getOrCreateSystemConfig(),
    prisma.user.count(),
    prisma.user.count({ where: { status: 1 } }),
    prisma.userSession.count({ where: { revokedAt: null } }),
    prisma.user.aggregate({ _sum: { trafficUsed: true } }),
    prisma.upstreamAccount.findMany({
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { nodes: true } } },
    }),
    prisma.upstreamNode.count({ where: { enabled: true } }),
    prisma.upstreamNode.count(),
    prisma.userSession.findMany({
      where: { revokedAt: null },
      orderBy: { lastSeenAt: "desc" },
      take: 8,
      include: { user: { select: { id: true, username: true } } },
    }),
  ]);

  return NextResponse.json({
    config,
    stats: {
      totalUsers,
      activeUsers,
      activeSessions: activeSessionsCount,
      totalTrafficBytes: Number(trafficAgg._sum.trafficUsed ?? BigInt(0)),
      masterAccounts: masterAccounts.length,
      enabledNodes: enabledNodesCount,
      totalNodes: totalNodesCount,
    },
    masters: masterAccounts.map((m) => ({
      id: m.id,
      label: m.label,
      username: m.username,
      isPremium: m.isPremium,
      status: m.status,
      lastError: m.lastError,
      lastSyncedAt: m.lastSyncedAt,
      nodesCount: m._count.nodes,
    })),
    recentSessions: recentSessions.map((s) => ({
      id: s.id,
      userId: s.userId,
      username: s.user.username,
      tunnelUsername: s.tunnelUsername,
      lastIp: s.lastIp,
      lastSeenAt: s.lastSeenAt,
      createdAt: s.createdAt,
    })),
  });
}
