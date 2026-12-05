import { NextRequest, NextResponse } from "next/server";
import {
  parseTelegramIdParam,
  requireBotInternal,
} from "@/lib/bot-internal-auth";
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

  const tgUser = await prisma.telegramUser.findUnique({
    where: { telegramId: tid },
  });
  if (!tgUser) {
    return NextResponse.json({ orders: [] });
  }

  const orders = await prisma.paymentOrder.findMany({
    where: { telegramUserId: tgUser.id },
    orderBy: { createdAt: "desc" },
    take: 10,
  });

  return NextResponse.json({
    orders: orders.map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      orderType: o.orderType,
      months: o.months,
      maxDevices: o.maxDevices,
      amountToman: o.amountToman,
      walletUsedToman: o.walletUsedToman,
      payableToman: o.payableToman,
      status: o.status,
      rejectReason: o.rejectReason,
      refundReason: o.refundReason,
      createdAt: o.createdAt.toISOString(),
    })),
  });
}
