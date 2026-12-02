import { NextRequest, NextResponse } from "next/server";
import { buildOpenApiSpec } from "@/lib/openapi-spec";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const proto =
    req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    req.nextUrl.protocol.replace(":", "") ||
    "http";
  const host =
    req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    req.headers.get("host") ||
    req.nextUrl.host ||
    "localhost:3000";

  const origin = `${proto}://${host}`;
  return NextResponse.json(buildOpenApiSpec(origin), {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
