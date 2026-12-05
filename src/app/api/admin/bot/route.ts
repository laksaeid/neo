import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { getPricingMatrix } from "@/lib/bot-pricing";
import { encryptSecret } from "@/lib/crypto";
import {
  getDecryptedBotToken,
  getOrCreateBotConfig,
} from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const updateBotSchema = z.object({
  enabled: z.boolean().optional(),
  botToken: z.string().optional(),
  adminTelegramIds: z.string().max(1000).optional(),
  cardNumber: z.string().max(64).optional(),
  cardHolderName: z.string().max(120).optional(),
  bankName: z.string().max(120).optional(),
  supportUsername: z.string().max(100).optional(),
  channelUsername: z.string().max(100).optional(),
  publicApiUrl: z.string().max(300).optional(),
  androidDownloadUrl: z.string().max(500).optional(),
  windowsDownloadUrl: z.string().max(500).optional(),
  basePriceToman: z.number().int().min(1000).max(50_000_000).optional(),
  defaultTrafficGb: z.number().int().min(-1).max(100_000).optional(),
  referralRewardToman: z.number().int().min(0).max(10_000_000).optional(),
  minTopupToman: z.number().int().min(10_000).max(50_000_000).optional(),
});

function maskToken(token: string | null): string {
  if (!token) return "";
  if (token.length <= 10) return "••••••";
  return `${token.slice(0, 6)}••••••${token.slice(-4)}`;
}

function serializeBotConfig(cfg: Awaited<ReturnType<typeof getOrCreateBotConfig>>) {
  const plainToken = getDecryptedBotToken(cfg);
  return {
    id: cfg.id,
    enabled: cfg.enabled,
    hasBotToken: Boolean(plainToken),
    maskedBotToken: maskToken(plainToken),
    adminTelegramIds: cfg.adminTelegramIds,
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
    updatedAt: cfg.updatedAt,
    pricingMatrix: getPricingMatrix(cfg.basePriceToman),
  };
}

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const cfg = await getOrCreateBotConfig();
  return NextResponse.json({ config: serializeBotConfig(cfg) });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => ({}));
  const parsed = updateBotSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid bot settings" },
      { status: 400 },
    );
  }

  await getOrCreateBotConfig();
  const d = parsed.data;
  const trimmedToken = d.botToken?.trim();

  const updated = await prisma.botConfig.update({
    where: { id: "default" },
    data: {
      ...(typeof d.enabled === "boolean" ? { enabled: d.enabled } : {}),
      ...(trimmedToken ? { botTokenEnc: encryptSecret(trimmedToken) } : {}),
      ...(d.adminTelegramIds !== undefined
        ? { adminTelegramIds: d.adminTelegramIds.trim() }
        : {}),
      ...(d.cardNumber !== undefined ? { cardNumber: d.cardNumber.trim() } : {}),
      ...(d.cardHolderName !== undefined
        ? { cardHolderName: d.cardHolderName.trim() }
        : {}),
      ...(d.bankName !== undefined ? { bankName: d.bankName.trim() } : {}),
      ...(d.supportUsername !== undefined
        ? { supportUsername: d.supportUsername.trim() }
        : {}),
      ...(d.channelUsername !== undefined
        ? { channelUsername: d.channelUsername.trim() }
        : {}),
      ...(d.publicApiUrl !== undefined
        ? { publicApiUrl: d.publicApiUrl.trim().replace(/\/+$/, "") }
        : {}),
      ...(d.androidDownloadUrl !== undefined
        ? { androidDownloadUrl: d.androidDownloadUrl.trim() }
        : {}),
      ...(d.windowsDownloadUrl !== undefined
        ? { windowsDownloadUrl: d.windowsDownloadUrl.trim() }
        : {}),
      ...(typeof d.basePriceToman === "number"
        ? { basePriceToman: d.basePriceToman }
        : {}),
      ...(typeof d.defaultTrafficGb === "number"
        ? { defaultTrafficGb: d.defaultTrafficGb }
        : {}),
      ...(typeof d.referralRewardToman === "number"
        ? { referralRewardToman: d.referralRewardToman }
        : {}),
      ...(typeof d.minTopupToman === "number"
        ? { minTopupToman: d.minTopupToman }
        : {}),
    },
  });

  return NextResponse.json({ config: serializeBotConfig(updated) });
}
