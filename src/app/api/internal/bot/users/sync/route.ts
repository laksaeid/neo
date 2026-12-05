import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  parseTelegramIdParam,
  requireBotInternal,
  serializeBotPublicConfig,
} from "@/lib/bot-internal-auth";
import { decryptSecret } from "@/lib/crypto";
import { computeRemainingSubscription } from "@/lib/format";
import {
  bindReferralCode,
  ensureTelegramReferralCode,
  getOrCreateBotConfig,
  getReferralStats,
} from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const syncSchema = z.object({
  telegramId: z.union([z.string(), z.number()]),
  tgUsername: z.string().nullable().optional(),
  firstName: z.string().nullable().optional(),
  lastName: z.string().nullable().optional(),
  startPayload: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const auth = requireBotInternal(req);
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => ({}));
  const parsed = syncSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid sync payload" },
      { status: 400 },
    );
  }

  const tid = parseTelegramIdParam(parsed.data.telegramId);
  if (tid === null) {
    return NextResponse.json({ error: "Invalid telegramId" }, { status: 400 });
  }

  const [cfg, tgUser] = await Promise.all([
    getOrCreateBotConfig(),
    prisma.telegramUser.upsert({
      where: { telegramId: tid },
      update: {
        tgUsername: parsed.data.tgUsername ?? null,
        firstName: parsed.data.firstName ?? null,
        lastName: parsed.data.lastName ?? null,
      },
      create: {
        telegramId: tid,
        tgUsername: parsed.data.tgUsername ?? null,
        firstName: parsed.data.firstName ?? null,
        lastName: parsed.data.lastName ?? null,
      },
      include: { user: true },
    }),
  ]);

  if (!tgUser.referralCode) {
    tgUser.referralCode = await ensureTelegramReferralCode(tgUser.id);
  }

  let referralBoundNotice: string | null = null;
  const payload = parsed.data.startPayload?.trim();
  if (payload && !tgUser.referredById) {
    const bound = await bindReferralCode(tgUser.id, payload);
    if (bound.ok) {
      referralBoundNotice = bound.referrerDisplay || "دوست خود";
      tgUser.referredById = "bound";
    }
  }

  const referralStats = await getReferralStats(tgUser.id);

  let subscription: {
    username: string;
    password: string;
    status: number;
    maxDevices: number;
    activeSessions: number;
    trafficUsed: number;
    trafficMax: number;
    expiresAt: string | null;
    remainingDays: number | null;
  } | null = null;

  if (tgUser.user) {
    const activeSessions = await prisma.userSession.count({
      where: { userId: tgUser.user.id, revokedAt: null },
    });
    const sub = computeRemainingSubscription(tgUser.user.expiresAt);
    let plainPass = "—";
    if (tgUser.vpnPasswordEnc) {
      try {
        plainPass = decryptSecret(tgUser.vpnPasswordEnc);
      } catch {
        plainPass = "—";
      }
    }
    subscription = {
      username: tgUser.user.username,
      password: plainPass,
      status: tgUser.user.status,
      maxDevices: tgUser.user.maxDevices,
      activeSessions,
      trafficUsed: Number(tgUser.user.trafficUsed),
      trafficMax:
        tgUser.user.trafficMax < BigInt(0) ? -1 : Number(tgUser.user.trafficMax),
      expiresAt: sub.expiresAtIso,
      remainingDays: sub.remainingDays,
    };
  }

  return NextResponse.json({
    tgUser: {
      id: tgUser.id,
      telegramId: tgUser.telegramId.toString(),
      tgUsername: tgUser.tgUsername,
      firstName: tgUser.firstName,
      lastName: tgUser.lastName,
      walletBalanceToman: tgUser.walletBalanceToman,
      referralCode: tgUser.referralCode,
      referredById: tgUser.referredById,
      referralEarnedToman: tgUser.referralEarnedToman,
      flowState: tgUser.flowState,
    },
    subscription,
    referralStats,
    referralBoundNotice,
    config: serializeBotPublicConfig(cfg),
  });
}
