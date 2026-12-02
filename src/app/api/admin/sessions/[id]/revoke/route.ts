import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { clearUserActiveIps } from "@/lib/redis";
import { notifyRelayKick } from "@/lib/sub-user-service";

export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const session = await prisma.userSession.update({
    where: { id },
    data: { revokedAt: new Date() },
  });

  await clearUserActiveIps(session.userId);
  void notifyRelayKick({ sessionIds: [session.id] });

  return NextResponse.json({ revoked: true });
}
