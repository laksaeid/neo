import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import {
  getOrCreateSystemConfig,
  rebuildRelayHostnames,
} from "@/lib/sync-service";

export const dynamic = "force-dynamic";

const updateSchema = z.object({
  dataPlaneMode: z.enum(["relay", "direct"]).optional(),
  relayBaseDomain: z.string().min(3).max(200).optional(),
  relayPort: z.number().int().min(1).max(65535).optional(),
  maxDevicesPolicy: z.enum(["strict", "evict_oldest"]).optional(),
  autoSyncMinutes: z.number().int().min(1).max(1440).optional(),
});

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const config = await getOrCreateSystemConfig();
  return NextResponse.json({ config });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => ({}));
  const parsed = updateSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid settings" },
      { status: 400 },
    );
  }

  const current = await getOrCreateSystemConfig();
  const cleanBaseDomain = parsed.data.relayBaseDomain
    ?.trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^\*\./, "")
    .replace(/\/+$/, "");

  const updated = await prisma.systemConfig.update({
    where: { id: "default" },
    data: {
      ...(parsed.data.dataPlaneMode ? { dataPlaneMode: parsed.data.dataPlaneMode } : {}),
      ...(cleanBaseDomain ? { relayBaseDomain: cleanBaseDomain } : {}),
      ...(parsed.data.relayPort ? { relayPort: parsed.data.relayPort } : {}),
      ...(parsed.data.maxDevicesPolicy
        ? { maxDevicesPolicy: parsed.data.maxDevicesPolicy }
        : {}),
      ...(parsed.data.autoSyncMinutes
        ? { autoSyncMinutes: parsed.data.autoSyncMinutes }
        : {}),
    },
  });

  if (cleanBaseDomain && cleanBaseDomain !== current.relayBaseDomain) {
    await rebuildRelayHostnames(cleanBaseDomain);
  }

  return NextResponse.json({ config: updated });
}
