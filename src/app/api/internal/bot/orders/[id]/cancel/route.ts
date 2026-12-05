import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  parseTelegramIdParam,
  requireBotInternal,
} from "@/lib/bot-internal-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const cancelSchema = z.object({
  telegramId: z.union([z.string(), z.number()]),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = requireBotInternal(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await req.json().catch(() => ({}));
  const parsed = cancelSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const tid = parseTelegramIdParam(parsed.data.telegramId);
  if (tid === null) {
    return NextResponse.json({ error: "Invalid telegramId" }, { status: 400 });
  }

  const tgUser = await prisma.telegramUser.findUnique({
    where: { telegramId: tid },
  });
  if (!tgUser) {
    return NextResponse.json({ ok: true });
  }

  await prisma.paymentOrder.updateMany({
    where: {
      id,
      telegramUserId: tgUser.id,
      status: "pending_receipt",
    },
    data: { status: "cancelled" },
  });

  await prisma.telegramUser.update({
    where: { id: tgUser.id },
    data: { flowState: null },
  });

  return NextResponse.json({ ok: true });
}
