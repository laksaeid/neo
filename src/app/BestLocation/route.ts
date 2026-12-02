import { errEnvelope, okEnvelope } from "@/lib/api-envelope";
import { prisma } from "@/lib/prisma";
import { getOrCreateSystemConfig } from "@/lib/sync-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const config = await getOrCreateSystemConfig();
    const best = await prisma.upstreamNode.findFirst({
      where: { enabled: true },
      orderBy: [{ health: "desc" }, { weight: "desc" }],
    });
    if (!best) {
      return errEnvelope(404, "No active servers available");
    }
    return okEnvelope({
      country_code: best.countryCode,
      location_name: best.countryName,
      short_name: best.shortName || best.countryCode,
      city: best.city,
      dc_id: best.dcId,
      hostname:
        config.dataPlaneMode === "direct"
          ? best.upstreamHostname
          : best.relayHostname,
    });
  } catch (err) {
    console.error("[GET /BestLocation] error:", err);
    return errEnvelope(500, "Failed determining best location");
  }
}
