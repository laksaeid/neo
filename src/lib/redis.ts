import Redis from "ioredis";

const globalForRedis = globalThis as unknown as {
  redisClient: Redis | undefined;
  memActiveIps: Map<string, Map<string, number>> | undefined;
};

const memActiveIps =
  globalForRedis.memActiveIps ?? new Map<string, Map<string, number>>();
if (process.env.NODE_ENV !== "production") {
  globalForRedis.memActiveIps = memActiveIps;
}

function getRedisClient(): Redis | null {
  const url = process.env.REDIS_URL?.trim();
  if (!url) return null;

  if (!globalForRedis.redisClient) {
    const client = new Redis(url, {
      maxRetriesPerRequest: 1,
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: 1200,
    });
    client.on("error", () => {
      // Handled per-operation with in-memory fallback
    });
    globalForRedis.redisClient = client;
  }
  return globalForRedis.redisClient;
}

export async function pingRedis(): Promise<"ok" | "unavailable"> {
  const client = getRedisClient();
  if (!client) return "unavailable";
  try {
    if (client.status === "wait") {
      await client.connect();
    }
    const res = await client.ping();
    return res === "PONG" ? "ok" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export async function recordAndCheckActiveIp(
  userId: string,
  clientIp: string,
  maxDevices: number,
  windowSecs = 60,
): Promise<{ allowed: boolean; activeCount: number }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const cutoff = nowSec - windowSecs;
  const key = `user:${userId}:active_ips`;
  const normalizedIp = clientIp || "unknown";

  const client = getRedisClient();
  if (client) {
    try {
      if (client.status === "wait") {
        await client.connect();
      }
      await client.zremrangebyscore(key, "-inf", cutoff);
      const existingScore = await client.zscore(key, normalizedIp);
      const currentCount = await client.zcard(key);

      if (existingScore === null && maxDevices > 0 && currentCount >= maxDevices) {
        return { allowed: false, activeCount: currentCount };
      }

      await client.zadd(key, nowSec, normalizedIp);
      await client.expire(key, windowSecs * 2);
      const updatedCount = await client.zcard(key);
      return { allowed: true, activeCount: updatedCount };
    } catch {
      // Fall back to in-memory map if Redis is temporarily unreachable
    }
  }

  let ipMap = memActiveIps.get(userId);
  if (!ipMap) {
    ipMap = new Map<string, number>();
    memActiveIps.set(userId, ipMap);
  }
  for (const [ip, ts] of ipMap.entries()) {
    if (ts <= cutoff) {
      ipMap.delete(ip);
    }
  }
  if (!ipMap.has(normalizedIp) && maxDevices > 0 && ipMap.size >= maxDevices) {
    return { allowed: false, activeCount: ipMap.size };
  }
  ipMap.set(normalizedIp, nowSec);
  return { allowed: true, activeCount: ipMap.size };
}

export async function getActiveIpsForUser(
  userId: string,
  windowSecs = 60,
): Promise<string[]> {
  const nowSec = Math.floor(Date.now() / 1000);
  const cutoff = nowSec - windowSecs;
  const key = `user:${userId}:active_ips`;

  const client = getRedisClient();
  if (client) {
    try {
      if (client.status === "wait") {
        await client.connect();
      }
      await client.zremrangebyscore(key, "-inf", cutoff);
      return await client.zrange(key, 0, -1);
    } catch {
      // Fallback
    }
  }

  const ipMap = memActiveIps.get(userId);
  if (!ipMap) return [];
  const active: string[] = [];
  for (const [ip, ts] of ipMap.entries()) {
    if (ts > cutoff) {
      active.push(ip);
    } else {
      ipMap.delete(ip);
    }
  }
  return active;
}

export async function clearUserActiveIps(userId: string): Promise<void> {
  memActiveIps.delete(userId);
  const client = getRedisClient();
  if (!client) return;
  try {
    if (client.status === "wait") {
      await client.connect();
    }
    await client.del(`user:${userId}:active_ips`);
  } catch {
    // Ignore
  }
}

export async function setCachedAuthToken(
  token: string,
  userId: string,
  ttlSecs: number,
): Promise<void> {
  const client = getRedisClient();
  if (!client) return;
  try {
    if (client.status === "wait") {
      await client.connect();
    }
    await client.set(`auth_token:${token}`, userId, "EX", ttlSecs);
  } catch {
    // DB store remains authoritative
  }
}

export async function consumeCachedAuthToken(token: string): Promise<string | null> {
  const client = getRedisClient();
  if (!client) return null;
  try {
    if (client.status === "wait") {
      await client.connect();
    }
    const key = `auth_token:${token}`;
    const userId = await client.get(key);
    if (userId) {
      await client.del(key);
    }
    return userId;
  } catch {
    return null;
  }
}
