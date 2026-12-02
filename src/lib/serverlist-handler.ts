import { prisma } from "./prisma";
import { getOrCreateSystemConfig } from "./sync-service";

export async function getWindscribeCompatibleServerList(params: {
  isPremiumParam: string;
}) {
  const config = await getOrCreateSystemConfig();
  const isProAllowed = params.isPremiumParam === "1";

  const nodes = await prisma.upstreamNode.findMany({
    where: {
      enabled: true,
      upstreamAccount: {
        status: { in: [1, 2] },
      },
    },
    orderBy: [{ countryName: "asc" }, { city: "asc" }, { health: "desc" }],
  });

  type CountryGroup = {
    id: number;
    name: string;
    country_code: string;
    short_name: string;
    status: number;
    premium_only: number;
    p2p: number;
    groups: Map<
      number,
      {
        id: number;
        city: string;
        nick: string;
        pro: number;
        gps?: string;
        health?: number;
        hosts: Array<{
          hostname: string;
          weight?: number;
          health?: number;
        }>;
      }
    >;
  };

  const byCountry = new Map<number, CountryGroup>();

  for (const node of nodes) {
    if (!isProAllowed && node.pro === 1) {
      continue;
    }

    const exposedHostname =
      config.dataPlaneMode === "direct" ? node.upstreamHostname : node.relayHostname;

    let country = byCountry.get(node.countryId);
    if (!country) {
      country = {
        id: node.countryId,
        name: node.countryName,
        country_code: node.countryCode,
        short_name: node.shortName || node.countryCode,
        status: 1,
        premium_only: 0,
        p2p: node.p2p,
        groups: new Map(),
      };
      byCountry.set(node.countryId, country);
    }

    let dc = country.groups.get(node.dcId);
    if (!dc) {
      dc = {
        id: node.dcId,
        city: node.city,
        nick: node.nick,
        pro: node.pro,
        gps: node.gps ?? undefined,
        health: node.health ?? undefined,
        hosts: [],
      };
      country.groups.set(node.dcId, dc);
    }

    dc.hosts.push({
      hostname: exposedHostname,
      weight: node.weight ?? 100,
      health: node.health ?? 95,
    });
  }

  return Array.from(byCountry.values()).map((c) => ({
    id: c.id,
    name: c.name,
    country_code: c.country_code,
    short_name: c.short_name,
    status: c.status,
    premium_only: c.premium_only,
    p2p: c.p2p,
    groups: Array.from(c.groups.values()),
  }));
}
