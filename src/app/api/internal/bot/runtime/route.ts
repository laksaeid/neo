import { NextRequest, NextResponse } from "next/server";
import {
  requireBotInternal,
  serializeBotPublicConfig,
} from "@/lib/bot-internal-auth";
import {
  getDecryptedBotToken,
  getEffectiveAdminIds,
  getOrCreateBotConfig,
} from "@/lib/payment-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = requireBotInternal(req);
  if (!auth.ok) return auth.response;

  const cfg = await getOrCreateBotConfig();
  return NextResponse.json({
    enabled: cfg.enabled,
    botToken: getDecryptedBotToken(cfg),
    adminTelegramIds: getEffectiveAdminIds(cfg),
    config: serializeBotPublicConfig(cfg),
  });
}
