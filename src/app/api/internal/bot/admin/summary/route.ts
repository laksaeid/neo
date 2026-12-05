import { NextRequest, NextResponse } from "next/server";
import { requireBotInternal } from "@/lib/bot-internal-auth";
import {
  getEffectivePayableToman,
  getOrCreateBotConfig,
} from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = requireBotInternal(req);
  if (!auth.ok) return auth.response;

  const [
    cfg,
    tgCount,
    activeUsers,
    pendingCount,
    approvedAgg,
    refundedAgg,
    pendingList,
  ] = await Promise.all([
    getOrCreateBotConfig(),
    prisma.telegramUser.count(),
    prisma.user.count({ where: { status: 1 } }),
    prisma.paymentOrder.count({ where: { status: "pending_review" } }),
    prisma.paymentOrder.aggregate({
      where: { status: "approved" },
      _sum: { amountToman: true },
      _count: { id: true },
    }),
    prisma.paymentOrder.aggregate({
      where: { status: "refunded" },
      _sum: { amountToman: true },
      _count: { id: true },
    }),
    prisma.paymentOrder.findMany({
      where: { status: "pending_review" },
      orderBy: { createdAt: "asc" },
      take: 10,
      include: { telegramUser: true },
    }),
  ]);

  return NextResponse.json({
    stats: {
      tgCount,
      activeUsers,
      pendingOrders: pendingCount,
      approvedCount: approvedAgg._count.id,
      totalRevenueToman: approvedAgg._sum.amountToman ?? 0,
      refundedCount: refundedAgg._count.id,
      totalRefundedToman: refundedAgg._sum.amountToman ?? 0,
      referralRewardToman: cfg.referralRewardToman,
    },
    pendingOrders: pendingList.map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      orderType: o.orderType,
      months: o.months,
      maxDevices: o.maxDevices,
      amountToman: o.amountToman,
      walletUsedToman: o.walletUsedToman,
      payableToman: getEffectivePayableToman(o),
      receiptFileId: o.receiptFileId,
      receiptText: o.receiptText,
      tgDisplay: o.telegramUser.tgUsername
        ? `@${o.telegramUser.tgUsername}`
        : o.telegramUser.firstName
          ? `${o.telegramUser.firstName} (${o.telegramUser.telegramId.toString()})`
          : o.telegramUser.telegramId.toString(),
    })),
  });
}
