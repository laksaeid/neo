import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkSubUserEligible } from "@/lib/sub-user-service";

export const dynamic = "force-dynamic";

const usageSchema = z.object({
  entries: z.array(
    z.object({
      userId: z.string().min(1),
      sessionId: z.string().min(1),
      bytes: z.number().int().nonnegative(),
    }),
  ),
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
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const raw = await req.json();
    const parsed = usageSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const bytesByUser = new Map<string, bigint>();
    const sessionIds = new Set<string>();

    for (const entry of parsed.data.entries) {
      sessionIds.add(entry.sessionId);
      if (entry.bytes > 0) {
        const prev = bytesByUser.get(entry.userId) ?? BigInt(0);
        bytesByUser.set(entry.userId, prev + BigInt(entry.bytes));
      }
    }

    const blockedUserIds: string[] = [];

    for (const [userId, delta] of bytesByUser.entries()) {
      try {
        const updated = await prisma.user.update({
          where: { id: userId },
          data: { trafficUsed: { increment: delta } },
        });
        if (!checkSubUserEligible(updated).ok) {
          blockedUserIds.push(userId);
        }
      } catch {
        blockedUserIds.push(userId);
      }
    }

    const sessionList = Array.from(sessionIds);
    const sessions =
      sessionList.length > 0
        ? await prisma.userSession.findMany({
            where: { id: { in: sessionList } },
            select: { id: true, revokedAt: true },
          })
        : [];
    const existingSet = new Set(sessions.map((s) => s.id));
    const revokedSessionIds = sessionList.filter(
      (id) => !existingSet.has(id) || sessions.find((s) => s.id === id)?.revokedAt !== null,
    );

    if (sessionList.length > 0) {
      await prisma.userSession.updateMany({
        where: { id: { in: sessionList }, revokedAt: null },
        data: { lastSeenAt: new Date() },
      });
    }

    return NextResponse.json({
      revokedSessionIds,
      blockedUserIds,
    });
  } catch (err) {
    console.error("[internal/relay/usage] error:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
