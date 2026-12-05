import { NextRequest, NextResponse } from "next/server";
import {
  parseTelegramIdParam,
  requireBotInternal,
} from "@/lib/bot-internal-auth";
import { getOrCreateBotConfig } from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ telegramId: string }> },
) {
  const auth = requireBotInternal(req);
  if (!auth.ok) return auth.response;

  const { telegramId } = await context.params;
  const tid = parseTelegramIdParam(telegramId);
  if (tid === null) {
    return NextResponse.json({ error: "Invalid telegramId" }, { status: 400 });
  }

  const [cfg, tgUser] = await Promise.all([
    getOrCreateBotConfig(),
    prisma.telegramUser.findUnique({ where: { telegramId: tid } }),
  ]);
  if (!tgUser) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const txns = await prisma.walletTransaction.findMany({
    where: { telegramUserId: tgUser.id },
    orderBy: { createdAt: "desc" },
    take: 8,
  });

  return NextResponse.json({
    balanceToman: tgUser.walletBalanceToman,
    referralEarnedToman: tgUser.referralEarnedToman,
    minTopupToman: cfg.minTopupToman,
    transactions: txns.map((t) => ({
      id: t.id,
      type: t.type,
      amountToman: t.amountToman,
      balanceAfter: t.balanceAfter,
      description: t.description,
      createdAt: t.createdAt.toISOString(),
    })),
  });
}
