import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { hashPassword, randomHex } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const bulkSchema = z.object({
  prefix: z.string().min(1).max(24).regex(/^[a-zA-Z0-9_-]+$/),
  count: z.number().int().min(1).max(100),
  maxDevices: z.number().int().min(1).max(100).default(2),
  trafficMaxGb: z.number().min(-1).default(-1),
  expiresDays: z.number().int().min(1).max(3650).nullable().optional(),
  isPremium: z.boolean().default(true),
});

const GB = BigInt(1024 * 1024 * 1024);

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const raw = await req.json();
    const parsed = bulkSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid input" },
        { status: 400 },
      );
    }

    const d = parsed.data;
    const trafficMax =
      d.trafficMaxGb < 0
        ? BigInt(-1)
        : BigInt(Math.round(d.trafficMaxGb)) * GB;
    const expiresAt =
      typeof d.expiresDays === "number" && d.expiresDays > 0
        ? new Date(Date.now() + d.expiresDays * 86_400_000)
        : null;

    const generated: Array<{
      username: string;
      password: string;
      accountHash: string;
    }> = [];

    for (let i = 0; i < d.count; i += 1) {
      const suffix = randomHex(3);
      const username = `${d.prefix}_${suffix}`;
      const password = randomHex(6);
      const accountHash = `ws_${randomHex(12)}`;

      await prisma.user.create({
        data: {
          username,
          passwordHash: hashPassword(password),
          accountHash,
          maxDevices: d.maxDevices,
          trafficMax,
          expiresAt,
          isPremium: d.isPremium,
          status: 1,
        },
      });

      generated.push({ username, password, accountHash });
    }

    return NextResponse.json({ created: generated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
