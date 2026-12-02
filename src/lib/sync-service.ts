import type { SystemConfig } from "@prisma/client";
import { decryptSecret, encryptSecret, randomHex } from "./crypto";
import { prisma } from "./prisma";
import {
  upstreamGetServerCredentials,
  upstreamGetServerList,
  upstreamGetSessionStatus,
} from "./windscribe-upstream";

export async function getOrCreateSystemConfig(): Promise<SystemConfig> {
  return prisma.systemConfig.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      dataPlaneMode: "relay",
      relayBaseDomain: "nodes.yourdomain.com",
      relayPort: 443,
      maxDevicesPolicy: "strict",
      locHash: "v1_initial",
      locRev: 1,
      autoSyncMinutes: 10,
    },
  });
}

function dnsSlug(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "node";
}

export function makeRelayHostname(params: {
  countryCode: string;
  city: string;
  dcId: number;
  hostIndex: number;
  baseDomain: string;
}): string {
  const cc = dnsSlug(params.countryCode).slice(0, 4);
  const citySlug = dnsSlug(params.city).slice(0, 20);
  const prefix = `${cc}-${citySlug}-${params.dcId}-${params.hostIndex}`.slice(0, 63);
  const cleanBase = params.baseDomain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^\*\./, "")
    .replace(/\/+$/, "");
  return `${prefix}.${cleanBase || "nodes.yourdomain.com"}`;
}

export async function syncUpstreamAccount(accountId: string): Promise<{
  syncedNodes: number;
  isPremium: boolean;
}> {
  const account = await prisma.upstreamAccount.findUnique({
    where: { id: accountId },
  });
  if (!account) {
    throw new Error("Master account not found");
  }

  const config = await getOrCreateSystemConfig();
  const sessionHash = decryptSecret(account.sessionAuthHashEnc);

  try {
    const sess = await upstreamGetSessionStatus(sessionHash, account.workingApi);
    const isPremium = (sess.is_premium ?? (account.isPremium ? 1 : 0)) === 1;
    const locHash = sess.loc_hash || account.locHash;
    const locRev = sess.loc_rev ?? account.locRev;
    const alc = Array.isArray(sess.alc) ? sess.alc : [];

    const [creds, locations] = await Promise.all([
      upstreamGetServerCredentials(sessionHash, sess.working_api ?? account.workingApi),
      upstreamGetServerList(
        locHash,
        isPremium ? 1 : 0,
        alc,
        sess.working_api ?? account.workingApi,
      ),
    ]);

    const existingNodes = await prisma.upstreamNode.findMany({
      where: { upstreamAccountId: account.id },
      select: { dcId: true, upstreamHostname: true, enabled: true },
    });
    const enabledMap = new Map<string, boolean>();
    for (const n of existingNodes) {
      enabledMap.set(`${n.dcId}:${n.upstreamHostname}`, n.enabled);
    }

    const incomingRows: Array<{
      upstreamAccountId: string;
      countryId: number;
      countryName: string;
      countryCode: string;
      shortName: string | null;
      p2p: number;
      dcId: number;
      city: string;
      nick: string;
      gps: string | null;
      pro: number;
      health: number | null;
      weight: number | null;
      upstreamHostname: string;
      relayHostname: string;
      enabled: boolean;
    }> = [];

    for (const loc of locations) {
      if (loc.status !== 1 || !Array.isArray(loc.groups)) continue;
      for (const dc of loc.groups) {
        const hosts = Array.isArray(dc.hosts) ? dc.hosts : [];
        hosts.forEach((host, idx) => {
          if (!host.hostname) return;
          const key = `${dc.id}:${host.hostname}`;
          incomingRows.push({
            upstreamAccountId: account.id,
            countryId: loc.id,
            countryName: loc.name,
            countryCode: loc.country_code,
            shortName: loc.short_name ?? loc.country_code,
            p2p: loc.p2p ?? 0,
            dcId: dc.id,
            city: dc.city,
            nick: dc.nick,
            gps: dc.gps ?? null,
            pro: dc.pro ?? 0,
            health: host.health ?? dc.health ?? null,
            weight: host.weight ?? null,
            upstreamHostname: host.hostname,
            relayHostname: makeRelayHostname({
              countryCode: loc.country_code,
              city: dc.city,
              dcId: dc.id,
              hostIndex: idx + 1,
              baseDomain: config.relayBaseDomain,
            }),
            enabled: enabledMap.get(key) ?? true,
          });
        });
      }
    }

    await prisma.$transaction(async (tx) => {
      for (const row of incomingRows) {
        await tx.upstreamNode.upsert({
          where: {
            dcId_upstreamHostname: {
              dcId: row.dcId,
              upstreamHostname: row.upstreamHostname,
            },
          },
          update: {
            upstreamAccountId: row.upstreamAccountId,
            countryId: row.countryId,
            countryName: row.countryName,
            countryCode: row.countryCode,
            shortName: row.shortName,
            p2p: row.p2p,
            city: row.city,
            nick: row.nick,
            gps: row.gps,
            pro: row.pro,
            health: row.health,
            weight: row.weight,
            relayHostname: row.relayHostname,
            enabled: row.enabled,
          },
          create: row,
        });
      }

      if (incomingRows.length > 0) {
        const incomingKeys = new Set(
          incomingRows.map((r) => `${r.dcId}:${r.upstreamHostname}`),
        );
        const stale = existingNodes.filter(
          (e) => !incomingKeys.has(`${e.dcId}:${e.upstreamHostname}`),
        );
        for (const s of stale) {
          await tx.upstreamNode.deleteMany({
            where: {
              upstreamAccountId: account.id,
              dcId: s.dcId,
              upstreamHostname: s.upstreamHostname,
            },
          });
        }
      }

      await tx.upstreamAccount.update({
        where: { id: account.id },
        data: {
          username: sess.username || account.username,
          locHash,
          locRev,
          isPremium,
          alcJson: alc,
          proxyUsernameEnc: encryptSecret(creds.username),
          proxyPasswordEnc: encryptSecret(creds.password),
          workingApi: sess.working_api ?? account.workingApi,
          status: 1,
          lastError: null,
          lastSyncedAt: new Date(),
        },
      });

      await tx.systemConfig.update({
        where: { id: "default" },
        data: {
          locRev: { increment: 1 },
          locHash: `sync_${randomHex(6)}`,
        },
      });
    });

    return { syncedNodes: incomingRows.length, isPremium };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await prisma.upstreamAccount.update({
      where: { id: account.id },
      data: {
        status: 2,
        lastError: msg,
      },
    });
    throw err;
  }
}

export async function rebuildRelayHostnames(newBaseDomain: string): Promise<void> {
  const nodes = await prisma.upstreamNode.findMany({
    orderBy: [{ dcId: "asc" }, { upstreamHostname: "asc" }],
  });
  const dcCounters = new Map<number, number>();

  await prisma.$transaction(
    nodes.map((node) => {
      const nextIdx = (dcCounters.get(node.dcId) ?? 0) + 1;
      dcCounters.set(node.dcId, nextIdx);
      const relayHostname = makeRelayHostname({
        countryCode: node.countryCode,
        city: node.city,
        dcId: node.dcId,
        hostIndex: nextIdx,
        baseDomain: newBaseDomain,
      });
      return prisma.upstreamNode.update({
        where: { id: node.id },
        data: { relayHostname },
      });
    }),
  );
}
