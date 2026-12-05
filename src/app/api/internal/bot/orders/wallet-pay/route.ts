import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  parseTelegramIdParam,
  requireBotInternal,
} from "@/lib/bot-internal-auth";
import { isValidDeviceTier, isValidPeriod } from "@/lib/bot-pricing";
import { paySubscriptionWithWallet } from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const walletPaySchema = z.object({
  telegramId: z.union([z.string(), z.number()]),
  months: z.number().int(),
  maxDevices: z.number().int(),
});

export async function POST(req: NextRequest) {
  const auth = requireBotInternal(req);
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => ({}));
  const parsed = walletPaySchema.safeParse(raw);
  if (
    !parsed.success ||
    !isValidPeriod(parsed.data.months) ||
    !isValidDeviceTier(parsed.data.maxDevices)
  ) {
    return NextResponse.json({ error: "پلن انتخاب‌شده نامعتبر است." }, { status: 400 });
  }

  const tid = parseTelegramIdParam(parsed.data.telegramId);
  if (tid === null) {
    return NextResponse.json({ error: "Invalid telegramId" }, { status: 400 });
  }

  const tgUser = await prisma.telegramUser.findUnique({
    where: { telegramId: tid },
  });
  if (!tgUser) {
    return NextResponse.json({ error: "حساب تلگرام یافت نشد." }, { status: 404 });
  }

  try {
    const res = await paySubscriptionWithWallet(
      tgUser.id,
      parsed.data.months,
      parsed.data.maxDevices,
    );
    return NextResponse.json({
      orderCode: res.orderCode,
      username: res.username,
      plainPassword: res.plainPassword,
      expiresAt: res.expiresAt?.toISOString() ?? null,
      remainingDays: res.remainingDays,
      amountToman: res.amountToman,
      newWalletBalance: res.newWalletBalance,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
