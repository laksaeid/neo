import type { BotConfig } from "@prisma/client";
import {
  formatToman,
  parseAdminTelegramIds,
} from "./bot-pricing";
import { decryptSecret, encryptSecret, hashPassword, randomHex } from "./crypto";
import { formatDateTime } from "./format";
import { prisma } from "./prisma";
import { computeRemainingSubscription } from "./sub-user-service";

export interface AdminMessageRef {
  chatId: string;
  messageId: number;
  hasCaption: boolean;
}

const GB = BigInt(1024 * 1024 * 1024);

export async function getOrCreateBotConfig(): Promise<BotConfig> {
  const existing = await prisma.botConfig.findUnique({
    where: { id: "default" },
  });
  if (existing) return existing;

  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const envAdmins = process.env.TELEGRAM_ADMIN_IDS?.trim() || "";

  return prisma.botConfig.create({
    data: {
      id: "default",
      enabled: Boolean(envToken),
      botTokenEnc: envToken ? encryptSecret(envToken) : null,
      adminTelegramIds: envAdmins,
      publicApiUrl: "http://185.229.117.163:3100",
      basePriceToman: 125000,
      defaultTrafficGb: -1,
    },
  });
}

export function getDecryptedBotToken(cfg: BotConfig): string | null {
  if (cfg.botTokenEnc) {
    try {
      const token = decryptSecret(cfg.botTokenEnc).trim();
      if (token) return token;
    } catch {
      // Fallback to env if decryption fails
    }
  }
  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  return envToken || null;
}

export function getEffectiveAdminIds(cfg: BotConfig): string[] {
  const fromDb = parseAdminTelegramIds(cfg.adminTelegramIds);
  if (fromDb.length > 0) return fromDb;
  return parseAdminTelegramIds(process.env.TELEGRAM_ADMIN_IDS || "");
}

export async function tgApiCall<T = unknown>(
  botToken: string,
  method: string,
  payload: Record<string, unknown>,
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
    } | null;
    if (!json?.ok) return null;
    return json.result ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function parseAdminMessageRefs(json: unknown): AdminMessageRef[] {
  if (!Array.isArray(json)) return [];
  return json.filter(
    (item): item is AdminMessageRef =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as AdminMessageRef).chatId === "string" &&
      typeof (item as AdminMessageRef).messageId === "number",
  );
}

async function updateAdminReceiptMessages(
  botToken: string | null,
  refs: AdminMessageRef[],
  statusBanner: string,
  order: {
    orderCode: string;
    months: number;
    maxDevices: number;
    amountToman: number;
    tgDisplay: string;
    vpnUsername?: string;
    rejectReason?: string | null;
  },
): Promise<void> {
  if (!botToken || refs.length === 0) return;

  const lines = [
    statusBanner,
    "",
    `🧾 کد سفارش: <code>${escapeHtml(order.orderCode)}</code>`,
    `👤 کاربر تلگرام: ${escapeHtml(order.tgDisplay)}`,
    `📦 پلن: <b>${order.months} ماهه</b> | <b>${order.maxDevices} دستگاه</b>`,
    `💳 مبلغ: <b>${escapeHtml(formatToman(order.amountToman))}</b>`,
  ];
  if (order.vpnUsername) {
    lines.push(`🔑 اکانت VPN: <code>${escapeHtml(order.vpnUsername)}</code>`);
  }
  if (order.rejectReason) {
    lines.push(`📝 دلیل رد: ${escapeHtml(order.rejectReason)}`);
  }

  const text = lines.join("\n");

  await Promise.all(
    refs.map((ref) =>
      tgApiCall(
        botToken,
        ref.hasCaption ? "editMessageCaption" : "editMessageText",
        {
          chat_id: ref.chatId,
          message_id: ref.messageId,
          ...(ref.hasCaption ? { caption: text } : { text }),
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: [] },
        },
      ),
    ),
  );
}

export async function approvePaymentOrder(
  orderId: string,
  reviewerLabel: string,
): Promise<{
  orderCode: string;
  username: string;
  expiresAt: Date | null;
  remainingDays: number | null;
}> {
  const cfg = await getOrCreateBotConfig();
  const botToken = getDecryptedBotToken(cfg);

  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.paymentOrder.findUnique({
      where: { id: orderId },
      include: {
        telegramUser: {
          include: { user: true },
        },
      },
    });
    if (!order) {
      throw new Error("Order not found");
    }
    if (order.status !== "pending_review") {
      throw new Error(`Order is already '${order.status}'`);
    }

    // Optimistic transition guard against concurrent approvals
    const claimed = await tx.paymentOrder.updateMany({
      where: { id: orderId, status: "pending_review" },
      data: { status: "approving" },
    });
    if (claimed.count !== 1) {
      throw new Error("Order was already processed");
    }

    const durationMs = order.months * 30 * 86_400_000;
    const trafficMax =
      order.trafficGb < 0
        ? BigInt(-1)
        : BigInt(Math.round(order.trafficGb)) * GB;

    const existingUser = order.telegramUser.user;
    let userRecord;
    let plainPassword: string | null = null;

    if (existingUser) {
      const baseTime =
        existingUser.expiresAt && existingUser.expiresAt.getTime() > Date.now()
          ? existingUser.expiresAt.getTime()
          : Date.now();
      const nextExpiry = new Date(baseTime + durationMs);

      userRecord = await tx.user.update({
        where: { id: existingUser.id },
        data: {
          status: 1,
          isPremium: true,
          maxDevices: order.maxDevices,
          trafficMax,
          trafficUsed: BigInt(0),
          expiresAt: nextExpiry,
        },
      });

      if (order.telegramUser.vpnPasswordEnc) {
        try {
          plainPassword = decryptSecret(order.telegramUser.vpnPasswordEnc);
        } catch {
          plainPassword = null;
        }
      }
      if (!plainPassword) {
        plainPassword = randomHex(6);
        await tx.user.update({
          where: { id: existingUser.id },
          data: { passwordHash: hashPassword(plainPassword) },
        });
        await tx.telegramUser.update({
          where: { id: order.telegramUserId },
          data: { vpnPasswordEnc: encryptSecret(plainPassword) },
        });
      }
    } else {
      const tgSuffix = order.telegramUser.telegramId.toString().slice(-6);
      const username = `tg_${tgSuffix}_${randomHex(2)}`;
      plainPassword = randomHex(6);
      const accountHash = `ws_${randomHex(12)}`;
      const nextExpiry = new Date(Date.now() + durationMs);

      userRecord = await tx.user.create({
        data: {
          username,
          passwordHash: hashPassword(plainPassword),
          accountHash,
          status: 1,
          isPremium: true,
          maxDevices: order.maxDevices,
          trafficUsed: BigInt(0),
          trafficMax,
          expiresAt: nextExpiry,
          note: `Telegram ${order.telegramUser.tgUsername ? `@${order.telegramUser.tgUsername}` : order.telegramUser.telegramId.toString()}`,
        },
      });

      await tx.telegramUser.update({
        where: { id: order.telegramUserId },
        data: {
          userId: userRecord.id,
          vpnPasswordEnc: encryptSecret(plainPassword),
        },
      });
    }

    const updatedOrder = await tx.paymentOrder.update({
      where: { id: order.id },
      data: {
        status: "approved",
        userId: userRecord.id,
        reviewedBy: reviewerLabel,
        reviewedAt: new Date(),
      },
    });

    return {
      order: updatedOrder,
      tgUser: order.telegramUser,
      user: userRecord,
      plainPassword,
      adminRefs: parseAdminMessageRefs(order.adminMessagesJson),
    };
  });

  const sub = computeRemainingSubscription(result.user.expiresAt);
  const tgDisplay = result.tgUser.tgUsername
    ? `@${result.tgUser.tgUsername}`
    : result.tgUser.firstName || result.tgUser.telegramId.toString();

  await updateAdminReceiptMessages(
    botToken,
    result.adminRefs,
    `✅ <b>تأیید و فعال‌سازی شد</b> (${escapeHtml(reviewerLabel)})`,
    {
      orderCode: result.order.orderCode,
      months: result.order.months,
      maxDevices: result.order.maxDevices,
      amountToman: result.order.amountToman,
      tgDisplay,
      vpnUsername: result.user.username,
    },
  );

  if (botToken) {
    const quotaText =
      result.user.trafficMax < BigInt(0)
        ? "نامحدود"
        : `${Math.round(Number(result.user.trafficMax) / Number(GB))} GB`;
    const msgLines = [
      `🎉 <b>پرداخت شما تأیید و اشتراک فعال شد!</b>`,
      "",
      `🧾 کد سفارش: <code>${escapeHtml(result.order.orderCode)}</code>`,
      `📦 پلن: <b>${result.order.months} ماهه</b> | <b>${result.order.maxDevices} دستگاه هم‌زمان</b>`,
      `📊 حجم: <b>${quotaText}</b>`,
      `⏳ اعتبار: <b>${sub.remainingDays ?? 0} روز</b> (${escapeHtml(formatDateTime(result.user.expiresAt, "fa"))})`,
      "",
      `🔑 <b>اطلاعات ورود در اپلیکیشن:</b>`,
      `👤 نام کاربری: <code>${escapeHtml(result.user.username)}</code>`,
      `🔒 رمز عبور: <code>${escapeHtml(result.plainPassword)}</code>`,
      ...(result.user.accountHash
        ? [`🆔 کد ورود تک‌فیلدی (Hash): <code>${escapeHtml(result.user.accountHash)}</code>`]
        : []),
      `🌐 آدرس سرور API (در Settings اپ): <code>${escapeHtml(cfg.publicApiUrl)}</code>`,
    ];

    await tgApiCall(botToken, "sendMessage", {
      chat_id: result.tgUser.telegramId.toString(),
      text: msgLines.join("\n"),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "👤 مشاهده پروفایل", callback_data: "profile:show" },
            { text: "📱 راهنمای اتصال", callback_data: "guide:show" },
          ],
          [{ text: "🏠 منوی اصلی", callback_data: "menu:home" }],
        ],
      },
    });
  }

  return {
    orderCode: result.order.orderCode,
    username: result.user.username,
    expiresAt: result.user.expiresAt,
    remainingDays: sub.remainingDays,
  };
}

export async function rejectPaymentOrder(
  orderId: string,
  reviewerLabel: string,
  reason?: string,
): Promise<{ orderCode: string }> {
  const cfg = await getOrCreateBotConfig();
  const botToken = getDecryptedBotToken(cfg);
  const cleanReason =
    reason?.trim() || "فیش واریزی توسط ادمین تأیید نشد.";

  const order = await prisma.paymentOrder.findUnique({
    where: { id: orderId },
    include: { telegramUser: true },
  });
  if (!order) {
    throw new Error("Order not found");
  }
  if (order.status !== "pending_review") {
    throw new Error(`Order is already '${order.status}'`);
  }

  const res = await prisma.paymentOrder.updateMany({
    where: { id: orderId, status: "pending_review" },
    data: {
      status: "rejected",
      rejectReason: cleanReason,
      reviewedBy: reviewerLabel,
      reviewedAt: new Date(),
    },
  });
  if (res.count !== 1) {
    throw new Error("Order was already processed");
  }

  const tgDisplay = order.telegramUser.tgUsername
    ? `@${order.telegramUser.tgUsername}`
    : order.telegramUser.firstName || order.telegramUser.telegramId.toString();

  await updateAdminReceiptMessages(
    botToken,
    parseAdminMessageRefs(order.adminMessagesJson),
    `❌ <b>رد شد</b> (${escapeHtml(reviewerLabel)})`,
    {
      orderCode: order.orderCode,
      months: order.months,
      maxDevices: order.maxDevices,
      amountToman: order.amountToman,
      tgDisplay,
      rejectReason: cleanReason,
    },
  );

  if (botToken) {
    const userMsg = [
      `❌ <b>متأسفانه پرداخت سفارش شما رد شد.</b>`,
      "",
      `🧾 کد سفارش: <code>${escapeHtml(order.orderCode)}</code>`,
      `📝 علت: ${escapeHtml(cleanReason)}`,
      "",
      `در صورت نیاز می‌توانید مجدداً سفارش ثبت کنید یا با پشتیبانی در ارتباط باشید.`,
    ].join("\n");

    await tgApiCall(botToken, "sendMessage", {
      chat_id: order.telegramUser.telegramId.toString(),
      text: userMsg,
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "🛒 ثبت سفارش جدید", callback_data: "buy:start" }],
          [
            { text: "💬 پشتیبانی", callback_data: "support:show" },
            { text: "🏠 منوی اصلی", callback_data: "menu:home" },
          ],
        ],
      },
    });
  }

  return { orderCode: order.orderCode };
}
