import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  parseTelegramIdParam,
  requireBotInternal,
} from "@/lib/bot-internal-auth";
import { bindReferralCode } from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const refSchema = z.object({
  code: z.string().min(1).max(64),
});

export async function POST(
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

  const raw = await req.json().catch(() => ({}));
  const parsed = refSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "کد معرف نامعتبر است." });
  }

  const tgUser = await prisma.telegramUser.findUnique({
    where: { telegramId: tid },
  });
  if (!tgUser) {
    return NextResponse.json({ ok: false, error: "کاربر یافت نشد." }, { status: 404 });
  }

  const res = await bindReferralCode(tgUser.id, parsed.data.code);
  if (res.ok) {
    await prisma.telegramUser.update({
      where: { id: tgUser.id },
      data: { flowState: null },
    });
  }
  return NextResponse.json(res);
}
