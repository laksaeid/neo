import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { syncUpstreamAccount } from "@/lib/sync-service";

export const dynamic = "force-dynamic";

function verifyCronSecret(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  const auth = req.headers.get("authorization") || "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  const provided = match?.[1]?.trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const accounts = await prisma.upstreamAccount.findMany({
    where: { status: { in: [1, 2] } },
    select: { id: true, label: true },
  });

  const results: Array<{ id: string; label: string; ok: boolean; syncedNodes?: number; error?: string }> = [];

  for (const acc of accounts) {
    try {
      const res = await syncUpstreamAccount(acc.id);
      results.push({ id: acc.id, label: acc.label, ok: true, syncedNodes: res.syncedNodes });
    } catch (err) {
      results.push({
        id: acc.id,
        label: acc.label,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return NextResponse.json({ results });
}
