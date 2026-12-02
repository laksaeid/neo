import { NextRequest } from "next/server";
import { errEnvelope, okEnvelope } from "@/lib/api-envelope";
import { getWindscribeCompatibleServerList } from "@/lib/serverlist-handler";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ is_premium: string; loc_hash: string }> },
) {
  try {
    const { is_premium } = await context.params;
    const locations = await getWindscribeCompatibleServerList({
      isPremiumParam: is_premium,
    });
    return okEnvelope(locations);
  } catch (err) {
    console.error("[GET /assets/serverlist/chrome] error:", err);
    return errEnvelope(500, "Failed loading server list");
  }
}
