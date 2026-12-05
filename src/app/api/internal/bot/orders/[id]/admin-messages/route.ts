import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireBotInternal } from "@/lib/bot-internal-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const adminMsgSchema = z.object({
  adminMessages: z.array(
    z.object({
      chatId: z.string(),
      messageId: z.number().int(),
      hasCaption: z.boolean(),
    }),
  ),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = requireBotInternal(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await req.json().catch(() => ({}));
  const parsed = adminMsgSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  await prisma.paymentOrder.update({
    where: { id },
    data: { adminMessagesJson: parsed.data.adminMessages as unknown as object },
  });

  return NextResponse.json({ ok: true });
}
