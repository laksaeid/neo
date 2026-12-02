import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { hashPassword } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { clearUserActiveIps } from "@/lib/redis";
import { notifyRelayKick } from "@/lib/sub-user-service";

export const dynamic = "force-dynamic";

const patchUserSchema = z.object({
  password: z.string().min(4).max(128).optional(),
  status: z.number().int().min(0).max(1).optional(),
  maxDevices: z.number().int().min(1).max(100).optional(),
  trafficMaxGb: z.number().min(-1).optional(),
  expiresDays: z.number().int().min(1).max(3650).nullable().optional(),
  isPremium: z.boolean().optional(),
  note: z.string().max(300).nullable().optional(),
});

const GB = BigInt(1024 * 1024 * 1024);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await req.json().catch(() => ({}));
  const parsed = patchUserSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid payload" },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const data: Record<string, unknown> = {};
  if (d.password) data.passwordHash = hashPassword(d.password);
  if (typeof d.status === "number") data.status = d.status;
  if (typeof d.maxDevices === "number") data.maxDevices = d.maxDevices;
  if (typeof d.isPremium === "boolean") data.isPremium = d.isPremium;
  if (d.note !== undefined) data.note = d.note;
  if (typeof d.trafficMaxGb === "number") {
    data.trafficMax =
      d.trafficMaxGb < 0
        ? BigInt(-1)
        : BigInt(Math.round(d.trafficMaxGb)) * GB;
  }
  if (d.expiresDays !== undefined) {
    data.expiresAt =
      typeof d.expiresDays === "number" && d.expiresDays > 0
        ? new Date(Date.now() + d.expiresDays * 86_400_000)
        : null;
  }

  const updated = await prisma.user.update({
    where: { id },
    data,
  });

  if (d.status === 0) {
    await prisma.userSession.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await clearUserActiveIps(id);
    void notifyRelayKick({ userIds: [id] });
  }

  return NextResponse.json({
    id: updated.id,
    status: updated.status,
  });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  await prisma.user.delete({ where: { id } });
  await clearUserActiveIps(id);
  void notifyRelayKick({ userIds: [id] });
  return NextResponse.json({ deleted: true });
}
