import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  parseTelegramIdParam,
  requireBotInternal,
} from "@/lib/bot-internal-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const flowSchema = z.object({
  flowState: z.string().nullable(),
  cancelPendingOrder: z.boolean().optional(),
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
  const parsed = flowSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid flow payload" }, { status: 400 });
  }

  const tgUser = await prisma.telegramUser.findUnique({
    where: { telegramId: tid },
  });
  if (!tgUser) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  let cancelledOrder = false;
  if (
    parsed.data.cancelPendingOrder &&
    tgUser.flowState?.startsWith("awaiting_receipt:")
  ) {
    const orderId = tgUser.flowState.slice("awaiting_receipt:".length);
    const res = await prisma.paymentOrder.updateMany({
      where: {
        id: orderId,
        telegramUserId: tgUser.id,
        status: "pending_receipt",
      },
      data: { status: "cancelled" },
    });
    cancelledOrder = res.count > 0;
  }

  await prisma.telegramUser.update({
    where: { id: tgUser.id },
    data: { flowState: parsed.data.flowState },
  });

  return NextResponse.json({ ok: true, cancelledOrder });
}
