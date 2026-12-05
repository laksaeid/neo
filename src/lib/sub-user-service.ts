import type { SystemConfig, User, UserSession } from "@prisma/client";
import { NextRequest } from "next/server";
import { verifyPassword } from "./crypto";
import { prisma } from "./prisma";

export async function findSubUserByLogin(
  usernameInput: string,
  passwordInput: string,
): Promise<User | null> {
  const uname = usernameInput.trim();
  if (!uname || !passwordInput) return null;

  const byUsername = await prisma.user.findUnique({
    where: { username: uname },
  });
  if (byUsername && verifyPassword(passwordInput, byUsername.passwordHash)) {
    return byUsername;
  }

  // Support windscribe-tauri Account Hash login mode (username === password === accountHash)
  if (uname === passwordInput.trim()) {
    const byHash = await prisma.user.findUnique({
      where: { accountHash: uname },
    });
    if (byHash) return byHash;
  }

  return null;
}

export function checkSubUserEligible(
  user: User,
): { ok: true } | { ok: false; errorCode: number; errorMessage: string } {
  if (user.status !== 1) {
    return {
      ok: false,
      errorCode: 1338,
      errorMessage: "اکانت شما غیرفعال شده است. / Account is disabled.",
    };
  }
  if (user.expiresAt && user.expiresAt.getTime() <= Date.now()) {
    return {
      ok: false,
      errorCode: 1339,
      errorMessage: "اشتراک شما منقضی شده است. / Subscription has expired.",
    };
  }
  if (user.trafficMax >= BigInt(0) && user.trafficUsed >= user.trafficMax) {
    return {
      ok: false,
      errorCode: 1345,
      errorMessage: "حجم ترافیک اشتراک شما به پایان رسیده است. / Traffic quota exceeded.",
    };
  }
  return { ok: true };
}

export function computeRemainingSubscription(expiresAt: Date | null): {
  expiresAtIso: string | null;
  expiresAtTs: number | null;
  remainingSeconds: number | null;
  remainingDays: number | null;
} {
  if (!expiresAt) {
    return {
      expiresAtIso: null,
      expiresAtTs: null,
      remainingSeconds: null,
      remainingDays: null,
    };
  }
  const expMs = expiresAt.getTime();
  const diffMs = Math.max(0, expMs - Date.now());
  return {
    expiresAtIso: expiresAt.toISOString(),
    expiresAtTs: Math.floor(expMs / 1000),
    remainingSeconds: Math.floor(diffMs / 1000),
    remainingDays: diffMs === 0 ? 0 : Math.ceil(diffMs / 86_400_000),
  };
}

export function buildSessionPayload(
  user: User,
  session: UserSession,
  config: SystemConfig,
  activeDevices?: number,
) {
  const sub = computeRemainingSubscription(user.expiresAt);
  return {
    username: user.username,
    user_id: user.id,
    email: null,
    email_status: 1,
    is_premium: user.isPremium ? 1 : 0,
    status: user.status,
    traffic_used: Number(user.trafficUsed),
    traffic_max: user.trafficMax < BigInt(0) ? -1 : Number(user.trafficMax),
    expires_at: sub.expiresAtIso,
    expires_at_ts: sub.expiresAtTs,
    remaining_days: sub.remainingDays,
    remaining_seconds: sub.remainingSeconds,
    max_devices: user.maxDevices,
    ...(typeof activeDevices === "number" ? { active_devices: activeDevices } : {}),
    loc_hash: config.locHash || "v1_initial",
    loc_rev: config.locRev || 1,
    alc: [],
    session_auth_hash: session.sessionAuthHash,
  };
}

export function extractBearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") || req.headers.get("Authorization");
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function extractClientIp(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

export async function notifyRelayKick(payload: {
  sessionIds?: string[];
  userIds?: string[];
}): Promise<void> {
  const controlUrl = process.env.RELAY_CONTROL_URL?.trim();
  const secret = process.env.RELAY_SHARED_SECRET?.trim();
  if (!controlUrl || !secret) return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    await fetch(`${controlUrl.replace(/\/+$/, "")}/kick`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-relay-secret": secret,
      },
      body: JSON.stringify({
        sessionIds: payload.sessionIds ?? [],
        userIds: payload.userIds ?? [],
      }),
      signal: controller.signal,
    });
  } catch {
    // Non-fatal if relay is disabled or unreachable in Model A
  } finally {
    clearTimeout(timer);
  }
}
