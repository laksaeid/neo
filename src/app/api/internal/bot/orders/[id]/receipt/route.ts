import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  parseTelegramIdParam,
  requireBotInternal,
} from "@/lib/bot-internal-auth";
import {
  getEffectiveAdminIds,
  getEffectivePayableToman,
  getOrCreateBotConfig,
} from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const receiptSchema = z.object({
  telegramId: z.union([z.string(), z.number()]),
  receiptFileId: z.string().nullable().optional(),
  receiptText: z.string().nullable().optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = requireBotInternal(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await req.json().catch(() => ({}));
  const parsed = receiptSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid receipt payload" }, { status: 400 });
  }

  const tid = parseTelegramIdParam(parsed.data.telegramId);
  if (tid === null) {
    return NextResponse.json({ error: "Invalid telegramId" }, { status: 400 });
  }

  const [cfg, tgUser, order] = await Promise.all([
    getOrCreateBotConfig(),
    prisma.telegramUser.findUnique({ where: { telegramId: tid } }),
    prisma.paymentOrder.findUnique({ where: { id } }),
  ]);

  if (!tgUser || !order || order.telegramUserId !== tgUser.id || order.status !== "pending_receipt") {
    if (tgUser) {
      await prisma.telegramUser.update({
        where: { id: tgUser.id },
        data: { flowState: null },
      });
    }
    return NextResponse.json(
      { error: "ORDER_NOT_AWAITING_RECEIPT" },
      { status: 400 },
    );
  }

  const updated = await prisma.paymentOrder.update({
    where: { id: order.id },
    data: {
      status: "pending_review",
      receiptFileId: parsed.data.receiptFileId ?? null,
      receiptText: parsed.data.receiptText ?? null,
    },
  });

  await prisma.telegramUser.update({
    where: { id: tgUser.id },
    data: { flowState: null },
  });

  const tgDisplay = tgUser.tgUsername
    ? `@${tgUser.tgUsername}`
    : tgUser.firstName
      ? `${tgUser.firstName} (${tgUser.telegramId.toString()})`
      : tgUser.telegramId.toString();

  return NextResponse.json({
    order: {
      id: updated.id,
      orderCode: updated.orderCode,
      orderType: updated.orderType,
      months: updated.months,
      maxDevices: updated.maxDevices,
      isRenewal: updated.isRenewal,
      amountToman: updated.amountToman,
      walletUsedToman: updated.walletUsedToman,
      payableToman: getEffectivePayableToman(updated),
      receiptText: updated.receiptText,
    },
    tgDisplay,
    adminTelegramIds: getEffectiveAdminIds(cfg),
  });
}
