import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { refundPaymentOrder } from "@/lib/payment-service";
import { clearUserActiveIps } from "@/lib/redis";
import { notifyRelayKick } from "@/lib/sub-user-service";

export const dynamic = "force-dynamic";

const refundSchema = z.object({
  reason: z.string().max(400).optional(),
  creditWallet: z.boolean().optional(),
  revokeSubscription: z.boolean().optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await req.json().catch(() => ({}));
  const parsed = refundSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid refund payload" },
      { status: 400 },
    );
  }

  try {
    const res = await refundPaymentOrder(
      id,
      `web:${auth.session.username}`,
      parsed.data,
    );
    if (res.revokedUserId) {
      await clearUserActiveIps(res.revokedUserId);
      void notifyRelayKick({ userIds: [res.revokedUserId] });
    }
    return NextResponse.json(res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
