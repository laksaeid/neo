import crypto from "node:crypto";
import type { BotConfig } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";

export function requireBotInternal(
  req: NextRequest,
): { ok: true } | { ok: false; response: NextResponse } {
  const expected =
    process.env.BOT_INTERNAL_SECRET?.trim() ||
    process.env.RELAY_SHARED_SECRET?.trim();
  const provided = req.headers.get("x-bot-secret")?.trim();
  if (!expected || !provided) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  return { ok: true };
}

export function serializeBotPublicConfig(cfg: BotConfig) {
  return {
    cardNumber: cfg.cardNumber,
    cardHolderName: cfg.cardHolderName,
    bankName: cfg.bankName,
    supportUsername: cfg.supportUsername,
    channelUsername: cfg.channelUsername,
    publicApiUrl: cfg.publicApiUrl,
    androidDownloadUrl: cfg.androidDownloadUrl,
    windowsDownloadUrl: cfg.windowsDownloadUrl,
    basePriceToman: cfg.basePriceToman,
    defaultTrafficGb: cfg.defaultTrafficGb,
    referralRewardToman: cfg.referralRewardToman,
    minTopupToman: cfg.minTopupToman,
  };
}

export function parseTelegramIdParam(raw: string | number | bigint): bigint | null {
  try {
    const str = String(raw).trim();
    if (!/^\d+$/.test(str)) return null;
    return BigInt(str);
  } catch {
    return null;
  }
}
