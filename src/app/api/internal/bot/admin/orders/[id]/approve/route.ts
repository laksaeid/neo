import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireBotInternal } from "@/lib/bot-internal-auth";
import { approvePaymentOrder } from "@/lib/payment-service";

export const dynamic = "force-dynamic";

const approveSchema = z.object({
  reviewer: z.string().min(1).max(120),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = requireBotInternal(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await req.json().catch(() => ({}));
  const parsed = approveSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid reviewer" }, { status: 400 });
  }

  try {
    const res = await approvePaymentOrder(id, parsed.data.reviewer);
    return NextResponse.json(res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
