import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const statusParam = req.nextUrl.searchParams.get("status")?.trim() || "all";

  const [orders, pendingCount, approvedCount, refundedCount, revenueAgg, refundedAgg] =
    await Promise.all([
      prisma.paymentOrder.findMany({
        where:
          statusParam && statusParam !== "all"
            ? { status: statusParam }
            : undefined,
        orderBy: { createdAt: "desc" },
        take: 200,
        include: {
          telegramUser: {
            select: {
              telegramId: true,
              tgUsername: true,
              firstName: true,
              lastName: true,
            },
          },
          user: {
            select: {
              id: true,
              username: true,
            },
          },
        },
      }),
      prisma.paymentOrder.count({ where: { status: "pending_review" } }),
      prisma.paymentOrder.count({ where: { status: "approved" } }),
      prisma.paymentOrder.count({ where: { status: "refunded" } }),
      prisma.paymentOrder.aggregate({
        where: { status: "approved" },
        _sum: { amountToman: true },
      }),
      prisma.paymentOrder.aggregate({
        where: { status: "refunded" },
        _sum: { amountToman: true },
      }),
    ]);

  return NextResponse.json({
    stats: {
      pendingCount,
      approvedCount,
      refundedCount,
      totalRevenueToman: revenueAgg._sum.amountToman ?? 0,
      totalRefundedToman: refundedAgg._sum.amountToman ?? 0,
    },
    orders: orders.map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      orderType: o.orderType,
      months: o.months,
      maxDevices: o.maxDevices,
      trafficGb: o.trafficGb,
      amountToman: o.amountToman,
      walletUsedToman: o.walletUsedToman,
      payableToman: o.payableToman,
      isRenewal: o.isRenewal,
      referralRewardPaid: o.referralRewardPaid,
      status: o.status,
      hasReceiptPhoto: Boolean(o.receiptFileId),
      receiptText: o.receiptText,
      reviewedBy: o.reviewedBy,
      rejectReason: o.rejectReason,
      reviewedAt: o.reviewedAt,
      refundedAt: o.refundedAt,
      refundedBy: o.refundedBy,
      refundReason: o.refundReason,
      createdAt: o.createdAt,
      telegramId: o.telegramUser.telegramId.toString(),
      tgUsername: o.telegramUser.tgUsername,
      tgFirstName: o.telegramUser.firstName,
      vpnUsername: o.user?.username ?? null,
    })),
  });
}
