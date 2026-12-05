import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  parseTelegramIdParam,
  requireBotInternal,
} from "@/lib/bot-internal-auth";
import {
  calculatePlanPrice,
  isValidDeviceTier,
  isValidPeriod,
} from "@/lib/bot-pricing";
import { randomHex } from "@/lib/crypto";
import { getOrCreateBotConfig } from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const createOrderSchema = z.object({
  telegramId: z.union([z.string(), z.number()]),
  orderType: z.enum(["subscription", "wallet_topup"]),
  months: z.number().int().optional(),
  maxDevices: z.number().int().optional(),
  useWallet: z.boolean().optional(),
  amountToman: z.number().int().optional(),
});

export async function POST(req: NextRequest) {
  const auth = requireBotInternal(req);
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => ({}));
  const parsed = createOrderSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid order payload" },
      { status: 400 },
    );
  }

  const tid = parseTelegramIdParam(parsed.data.telegramId);
  if (tid === null) {
    return NextResponse.json({ error: "Invalid telegramId" }, { status: 400 });
  }

  const [cfg, tgUser] = await Promise.all([
    getOrCreateBotConfig(),
    prisma.telegramUser.findUnique({ where: { telegramId: tid } }),
  ]);

  if (!tgUser) {
    return NextResponse.json({ error: "کاربر یافت نشد." }, { status: 404 });
  }
  if (!cfg.cardNumber.trim()) {
    return NextResponse.json(
      { error: "NO_CARD_CONFIGURED" },
      { status: 400 },
    );
  }

  if (parsed.data.orderType === "wallet_topup") {
    const amount = parsed.data.amountToman ?? 0;
    if (amount < cfg.minTopupToman || amount > 50_000_000) {
      return NextResponse.json(
        { error: `مبلغ شارژ باید بین ${cfg.minTopupToman} تا ۵۰,۰۰۰,۰۰۰ تومان باشد.` },
        { status: 400 },
      );
    }

    const order = await prisma.paymentOrder.create({
      data: {
        orderCode: `WL-${randomHex(3).toUpperCase()}`,
        orderType: "wallet_topup",
        telegramUserId: tgUser.id,
        months: 0,
        maxDevices: 0,
        trafficGb: -1,
        amountToman: amount,
        walletUsedToman: 0,
        payableToman: amount,
        isRenewal: false,
        status: "pending_receipt",
      },
    });

    await prisma.telegramUser.update({
      where: { id: tgUser.id },
      data: { flowState: `awaiting_receipt:${order.id}` },
    });

    return NextResponse.json({
      order: {
        id: order.id,
        orderCode: order.orderCode,
        orderType: order.orderType,
        months: order.months,
        maxDevices: order.maxDevices,
        amountToman: order.amountToman,
        walletUsedToman: order.walletUsedToman,
        payableToman: order.payableToman,
      },
      walletBalanceToman: tgUser.walletBalanceToman,
      defaultTrafficGb: cfg.defaultTrafficGb,
      card: {
        cardNumber: cfg.cardNumber,
        cardHolderName: cfg.cardHolderName,
        bankName: cfg.bankName,
      },
    });
  }

  const m = parsed.data.months ?? 0;
  const d = parsed.data.maxDevices ?? 0;
  if (!isValidPeriod(m) || !isValidDeviceTier(d)) {
    return NextResponse.json({ error: "پلن نامعتبر است." }, { status: 400 });
  }

  const totalPrice = calculatePlanPrice(cfg.basePriceToman, m, d);
  const walletUsedToman = parsed.data.useWallet
    ? Math.min(tgUser.walletBalanceToman, Math.max(0, totalPrice - 1000))
    : 0;
  const payableToman = Math.max(0, totalPrice - walletUsedToman);

  const order = await prisma.paymentOrder.create({
    data: {
      orderCode: `NEO-${randomHex(3).toUpperCase()}`,
      orderType: "subscription",
      telegramUserId: tgUser.id,
      userId: tgUser.userId,
      months: m,
      maxDevices: d,
      trafficGb: cfg.defaultTrafficGb,
      amountToman: totalPrice,
      walletUsedToman,
      payableToman,
      isRenewal: Boolean(tgUser.userId),
      status: "pending_receipt",
    },
  });

  await prisma.telegramUser.update({
    where: { id: tgUser.id },
    data: { flowState: `awaiting_receipt:${order.id}` },
  });

  return NextResponse.json({
    order: {
      id: order.id,
      orderCode: order.orderCode,
      orderType: order.orderType,
      months: order.months,
      maxDevices: order.maxDevices,
      amountToman: order.amountToman,
      walletUsedToman: order.walletUsedToman,
      payableToman: order.payableToman,
    },
    walletBalanceToman: tgUser.walletBalanceToman,
    defaultTrafficGb: cfg.defaultTrafficGb,
    card: {
      cardNumber: cfg.cardNumber,
      cardHolderName: cfg.cardHolderName,
      bankName: cfg.bankName,
    },
  });
}
