import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const patchNodeSchema = z.discriminatedUnion("scope", [
  z.object({
    scope: z.literal("node"),
    id: z.string().min(1),
    enabled: z.boolean(),
  }),
  z.object({
    scope: z.literal("country"),
    countryCode: z.string().min(1),
    enabled: z.boolean(),
  }),
]);

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const q = req.nextUrl.searchParams.get("q")?.trim() || "";
  const country = req.nextUrl.searchParams.get("country")?.trim() || "";

  const nodes = await prisma.upstreamNode.findMany({
    where: {
      ...(country && country !== "ALL" ? { countryCode: country } : {}),
      ...(q
        ? {
            OR: [
              { countryName: { contains: q, mode: "insensitive" } },
              { city: { contains: q, mode: "insensitive" } },
              { nick: { contains: q, mode: "insensitive" } },
              { upstreamHostname: { contains: q, mode: "insensitive" } },
              { relayHostname: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ countryName: "asc" }, { city: "asc" }, { dcId: "asc" }],
    include: {
      upstreamAccount: {
        select: { label: true },
      },
    },
  });

  const countries = await prisma.upstreamNode.findMany({
    distinct: ["countryCode"],
    select: { countryCode: true, countryName: true },
    orderBy: { countryName: "asc" },
  });

  return NextResponse.json({
    nodes: nodes.map((n) => ({
      id: n.id,
      countryId: n.countryId,
      countryName: n.countryName,
      countryCode: n.countryCode,
      dcId: n.dcId,
      city: n.city,
      nick: n.nick,
      pro: n.pro,
      health: n.health,
      upstreamHostname: n.upstreamHostname,
      relayHostname: n.relayHostname,
      enabled: n.enabled,
      masterLabel: n.upstreamAccount.label,
    })),
    countries,
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => ({}));
  const parsed = patchNodeSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid update payload" }, { status: 400 });
  }

  if (parsed.data.scope === "node") {
    await prisma.upstreamNode.update({
      where: { id: parsed.data.id },
      data: { enabled: parsed.data.enabled },
    });
  } else {
    await prisma.upstreamNode.updateMany({
      where: { countryCode: parsed.data.countryCode },
      data: { enabled: parsed.data.enabled },
    });
  }

  return NextResponse.json({ ok: true });
}
