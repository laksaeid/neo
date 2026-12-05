import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { hashPassword, randomHex } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { getActiveIpsForUser } from "@/lib/redis";
import { computeRemainingSubscription } from "@/lib/sub-user-service";

export const dynamic = "force-dynamic";

const createUserSchema = z.object({
  username: z.string().min(2).max(64).regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(4).max(128),
  generateAccountHash: z.boolean().optional().default(true),
  accountHash: z.string().optional(),
  maxDevices: z.number().int().min(1).max(100).default(2),
  trafficMaxGb: z.number().min(-1).default(-1),
  expiresDays: z.number().int().min(1).max(3650).nullable().optional(),
  isPremium: z.boolean().default(true),
  note: z.string().max(300).optional(),
});

const GB = BigInt(1024 * 1024 * 1024);

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const q = req.nextUrl.searchParams.get("q")?.trim() || "";
  const statusParam = req.nextUrl.searchParams.get("status");

  const users = await prisma.user.findMany({
    where: {
      ...(q
        ? {
            OR: [
              { username: { contains: q, mode: "insensitive" } },
              { note: { contains: q, mode: "insensitive" } },
              { accountHash: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(statusParam === "0" || statusParam === "1"
        ? { status: Number(statusParam) }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    include: {
      _count: {
        select: {
          sessions: { where: { revokedAt: null } },
        },
      },
    },
  });

  const enriched = await Promise.all(
    users.map(async (u) => {
      const onlineIps = await getActiveIpsForUser(u.id);
      const sub = computeRemainingSubscription(u.expiresAt);
      return {
        id: u.id,
        username: u.username,
        accountHash: u.accountHash,
        note: u.note,
        status: u.status,
        isPremium: u.isPremium,
        maxDevices: u.maxDevices,
        trafficUsed: Number(u.trafficUsed),
        trafficMax: u.trafficMax < BigInt(0) ? -1 : Number(u.trafficMax),
        expiresAt: u.expiresAt,
        remainingDays: sub.remainingDays,
        createdAt: u.createdAt,
        activeSessions: u._count.sessions,
        onlineIps,
      };
    }),
  );

  return NextResponse.json({ users: enriched });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const raw = await req.json();
    const parsed = createUserSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid input" },
        { status: 400 },
      );
    }

    const d = parsed.data;
    const accountHash = d.accountHash?.trim()
      ? d.accountHash.trim()
      : d.generateAccountHash
        ? `ws_${randomHex(12)}`
        : null;

    const trafficMax =
      d.trafficMaxGb < 0
        ? BigInt(-1)
        : BigInt(Math.round(d.trafficMaxGb)) * GB;

    const expiresAt =
      typeof d.expiresDays === "number" && d.expiresDays > 0
        ? new Date(Date.now() + d.expiresDays * 86_400_000)
        : null;

    const created = await prisma.user.create({
      data: {
        username: d.username.trim(),
        passwordHash: hashPassword(d.password),
        accountHash,
        maxDevices: d.maxDevices,
        trafficMax,
        expiresAt,
        isPremium: d.isPremium,
        note: d.note?.trim() || null,
        status: 1,
      },
    });

    return NextResponse.json({
      user: {
        id: created.id,
        username: created.username,
        accountHash: created.accountHash,
        maxDevices: created.maxDevices,
        trafficMax:
          created.trafficMax < BigInt(0) ? -1 : Number(created.trafficMax),
        expiresAt: created.expiresAt,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
