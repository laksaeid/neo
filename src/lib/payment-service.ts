import type { BotConfig, Prisma, TelegramUser, User } from "@prisma/client";
import {
  calculatePlanPrice,
  formatToman,
  parseAdminTelegramIds,
  type DeviceTier,
  type SubscriptionPeriod,
} from "./bot-pricing";
import { decryptSecret, encryptSecret, hashPassword, randomHex } from "./crypto";
import {
  computeRemainingSubscription,
  formatDateTime,
  formatRemainingDurationFa,
} from "./format";
import { prisma } from "./prisma";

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
      referralRewardToman: 25000,
      minTopupToman: 50000,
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

export function getEffectivePayableToman(order: {
  amountToman: number;
  walletUsedToman: number;
  payableToman: number;
}): number {
  if (order.payableToman > 0 || order.walletUsedToman > 0) {
    return order.payableToman;
  }
  return order.amountToman;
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

function formatTgUserDisplay(tg: {
  tgUsername: string | null;
  firstName: string | null;
  telegramId: bigint;
}): string {
  if (tg.tgUsername) return `@${tg.tgUsername}`;
  if (tg.firstName) return `${tg.firstName} (${tg.telegramId.toString()})`;
  return tg.telegramId.toString();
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
    orderType: string;
    months: number;
    maxDevices: number;
    amountToman: number;
    walletUsedToman?: number;
    tgDisplay: string;
    vpnUsername?: string | null;
    rejectReason?: string | null;
    refundReason?: string | null;
  },
): Promise<void> {
  if (!botToken || refs.length === 0) return;

  const isTopup = order.orderType === "wallet_topup";
  const lines = [
    statusBanner,
    "",
    `🧾 کد سفارش: <code>${escapeHtml(order.orderCode)}</code>`,
    `👤 کاربر تلگرام: ${escapeHtml(order.tgDisplay)}`,
    isTopup
      ? `💰 نوع: <b>شارژ کیف پول</b>`
      : `📦 پلن: <b>${order.months} ماهه</b> | <b>${order.maxDevices} دستگاه</b>`,
    `💳 مبلغ کل: <b>${escapeHtml(formatToman(order.amountToman))}</b>`,
  ];
  if (!isTopup && (order.walletUsedToman ?? 0) > 0) {
    lines.push(
      `👛 کسر از کیف پول: <b>${escapeHtml(formatToman(order.walletUsedToman!))}</b>`,
    );
  }
  if (order.vpnUsername) {
    lines.push(`🔑 اکانت VPN: <code>${escapeHtml(order.vpnUsername)}</code>`);
  }
  if (order.rejectReason) {
    lines.push(`📝 دلیل رد: ${escapeHtml(order.rejectReason)}`);
  }
  if (order.refundReason) {
    lines.push(`📝 دلیل استرداد: ${escapeHtml(order.refundReason)}`);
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

export function generateReferralCode(): string {
  return `REF${randomHex(3).toUpperCase()}`;
}

export async function ensureTelegramReferralCode(
  tgUserId: string,
): Promise<string> {
  const current = await prisma.telegramUser.findUnique({
    where: { id: tgUserId },
    select: { referralCode: true },
  });
  if (current?.referralCode) return current.referralCode;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateReferralCode();
    try {
      const updated = await prisma.telegramUser.update({
        where: { id: tgUserId },
        data: { referralCode: code },
        select: { referralCode: true },
      });
      return updated.referralCode ?? code;
    } catch {
      // Retry if rare unique collision occurred
    }
  }
  throw new Error("Failed assigning referral code");
}

export async function bindReferralCode(
  tgUserId: string,
  rawCode: string,
): Promise<{ ok: boolean; referrerDisplay?: string; error?: string }> {
  const normalized = rawCode
    .trim()
    .replace(/^ref_/i, "")
    .toUpperCase();

  if (!normalized || !/^[A-Z0-9_-]{4,24}$/.test(normalized)) {
    return { ok: false, error: "فرمت کد معرف معتبر نیست." };
  }

  const current = await prisma.telegramUser.findUnique({
    where: { id: tgUserId },
    select: { id: true, referredById: true, tgUsername: true, firstName: true, telegramId: true },
  });
  if (!current) {
    return { ok: false, error: "کاربر یافت نشد." };
  }
  if (current.referredById) {
    return { ok: false, error: "شما قبلاً کد معرف خود را ثبت کرده‌اید." };
  }

  const referrer = await prisma.telegramUser.findUnique({
    where: { referralCode: normalized },
  });
  if (!referrer) {
    return { ok: false, error: "کد معرف واردشده یافت نشد." };
  }
  if (referrer.id === current.id) {
    return { ok: false, error: "امکان ثبت کد معرف خودتان وجود ندارد." };
  }

  await prisma.telegramUser.update({
    where: { id: current.id },
    data: { referredById: referrer.id },
  });

  const cfg = await getOrCreateBotConfig();
  const botToken = getDecryptedBotToken(cfg);
  if (botToken) {
    const joinerName = escapeHtml(formatTgUserDisplay(current));
    const rewardLine =
      cfg.referralRewardToman > 0
        ? `\nپس از اولین خرید موفق او، مبلغ <b>${escapeHtml(formatToman(cfg.referralRewardToman))}</b> به کیف پول شما واریز می‌شود.`
        : "";
    void tgApiCall(botToken, "sendMessage", {
      chat_id: referrer.telegramId.toString(),
      text: `🎁 <b>یک عضو جدید با لینک دعوت شما وارد شد!</b>\n👤 کاربر: ${joinerName}${rewardLine}`,
      parse_mode: "HTML",
    });
  }

  return {
    ok: true,
    referrerDisplay: formatTgUserDisplay(referrer),
  };
}

export async function getReferralStats(tgUserId: string): Promise<{
  referralCode: string;
  invitedCount: number;
  buyersCount: number;
  totalEarnedToman: number;
}> {
  const referralCode = await ensureTelegramReferralCode(tgUserId);
  const [userRow, invitedCount, buyersCount] = await Promise.all([
    prisma.telegramUser.findUnique({
      where: { id: tgUserId },
      select: { referralEarnedToman: true },
    }),
    prisma.telegramUser.count({
      where: { referredById: tgUserId },
    }),
    prisma.telegramUser.count({
      where: {
        referredById: tgUserId,
        orders: {
          some: {
            orderType: "subscription",
            status: "approved",
          },
        },
      },
    }),
  ]);

  return {
    referralCode,
    invitedCount,
    buyersCount,
    totalEarnedToman: userRow?.referralEarnedToman ?? 0,
  };
}

interface ReferralRewardNotice {
  referrerTelegramId: bigint;
  rewardToman: number;
  newBalance: number;
  orderCode: string;
}

async function grantReferralRewardTx(
  tx: Prisma.TransactionClient,
  cfg: BotConfig,
  order: {
    id: string;
    orderCode: string;
    orderType: string;
    referralRewardPaid: boolean;
  },
  tgUser: { id: string; referredById: string | null },
): Promise<ReferralRewardNotice | null> {
  if (
    order.orderType !== "subscription" ||
    order.referralRewardPaid ||
    !tgUser.referredById ||
    cfg.referralRewardToman <= 0
  ) {
    return null;
  }

  const referrer = await tx.telegramUser.findUnique({
    where: { id: tgUser.referredById },
  });
  if (!referrer || referrer.id === tgUser.id) {
    return null;
  }

  const reward = cfg.referralRewardToman;
  const updatedReferrer = await tx.telegramUser.update({
    where: { id: referrer.id },
    data: {
      walletBalanceToman: { increment: reward },
      referralEarnedToman: { increment: reward },
    },
  });

  await tx.walletTransaction.create({
    data: {
      telegramUserId: referrer.id,
      type: "referral_reward",
      amountToman: reward,
      balanceAfter: updatedReferrer.walletBalanceToman,
      description: `پاداش دعوت از خرید سفارش ${order.orderCode}`,
      orderId: order.id,
    },
  });

  await tx.paymentOrder.update({
    where: { id: order.id },
    data: { referralRewardPaid: true },
  });

  return {
    referrerTelegramId: updatedReferrer.telegramId,
    rewardToman: reward,
    newBalance: updatedReferrer.walletBalanceToman,
    orderCode: order.orderCode,
  };
}

async function sendReferralRewardNotice(
  botToken: string | null,
  notice: ReferralRewardNotice | null,
): Promise<void> {
  if (!botToken || !notice) return;
  const lines = [
    `🎁 <b>تبریک! پاداش دعوت به کیف پول شما واریز شد</b>`,
    `━━━━━━━━━━━━━━━`,
    `💵 مبلغ پاداش: <b>+${escapeHtml(formatToman(notice.rewardToman))}</b>`,
    `🧾 بابت سفارش: <code>${escapeHtml(notice.orderCode)}</code>`,
    `👛 موجودی جدید کیف پول: <b>${escapeHtml(formatToman(notice.newBalance))}</b>`,
  ];
  await tgApiCall(botToken, "sendMessage", {
    chat_id: notice.referrerTelegramId.toString(),
    text: lines.join("\n"),
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "💰 مشاهده کیف پول", callback_data: "wallet:show" },
          { text: "🎁 آمار دعوت‌ها", callback_data: "referral:show" },
        ],
      ],
    },
  });
}

async function provisionOrRenewVpnUserTx(
  tx: Prisma.TransactionClient,
  order: {
    telegramUserId: string;
    months: number;
    maxDevices: number;
    trafficGb: number;
  },
  tgUser: TelegramUser & { user: User | null },
): Promise<{ userRecord: User; plainPassword: string }> {
  const durationMs = order.months * 30 * 86_400_000;
  const trafficMax =
    order.trafficGb < 0
      ? BigInt(-1)
      : BigInt(Math.round(order.trafficGb)) * GB;

  const existingUser = tgUser.user;
  if (existingUser) {
    const baseTime =
      existingUser.expiresAt && existingUser.expiresAt.getTime() > Date.now()
        ? existingUser.expiresAt.getTime()
        : Date.now();
    const nextExpiry = new Date(baseTime + durationMs);

    const userRecord = await tx.user.update({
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

    let plainPassword: string | null = null;
    if (tgUser.vpnPasswordEnc) {
      try {
        plainPassword = decryptSecret(tgUser.vpnPasswordEnc);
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
    return { userRecord, plainPassword };
  }

  const tgSuffix = tgUser.telegramId.toString().slice(-6);
  const username = `tg_${tgSuffix}_${randomHex(2)}`;
  const plainPassword = randomHex(6);
  const accountHash = `ws_${randomHex(12)}`;
  const nextExpiry = new Date(Date.now() + durationMs);

  const userRecord = await tx.user.create({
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
      note: `Telegram ${tgUser.tgUsername ? `@${tgUser.tgUsername}` : tgUser.telegramId.toString()}`,
    },
  });

  await tx.telegramUser.update({
    where: { id: order.telegramUserId },
    data: {
      userId: userRecord.id,
      vpnPasswordEnc: encryptSecret(plainPassword),
    },
  });

  return { userRecord, plainPassword };
}

export async function paySubscriptionWithWallet(
  tgUserId: string,
  months: SubscriptionPeriod,
  maxDevices: DeviceTier,
): Promise<{
  orderCode: string;
  username: string;
  plainPassword: string;
  accountHash: string | null;
  expiresAt: Date | null;
  remainingDays: number | null;
  amountToman: number;
  newWalletBalance: number;
}> {
  const cfg = await getOrCreateBotConfig();
  const botToken = getDecryptedBotToken(cfg);
  const amountToman = calculatePlanPrice(cfg.basePriceToman, months, maxDevices);

  const result = await prisma.$transaction(async (tx) => {
    const tgUser = await tx.telegramUser.findUnique({
      where: { id: tgUserId },
      include: { user: true },
    });
    if (!tgUser) {
      throw new Error("حساب تلگرام یافت نشد.");
    }

    const debited = await tx.telegramUser.updateMany({
      where: {
        id: tgUserId,
        walletBalanceToman: { gte: amountToman },
      },
      data: {
        walletBalanceToman: { decrement: amountToman },
      },
    });
    if (debited.count !== 1) {
      throw new Error("موجودی کیف پول برای خرید این پلن کافی نیست.");
    }

    const updatedTg = await tx.telegramUser.findUniqueOrThrow({
      where: { id: tgUserId },
      include: { user: true },
    });

    const orderCode = `WS-${randomHex(3).toUpperCase()}`;
    const order = await tx.paymentOrder.create({
      data: {
        orderCode,
        orderType: "subscription",
        telegramUserId: tgUserId,
        userId: tgUser.userId,
        months,
        maxDevices,
        trafficGb: cfg.defaultTrafficGb,
        amountToman,
        walletUsedToman: amountToman,
        payableToman: 0,
        isRenewal: Boolean(tgUser.userId),
        status: "approved",
        reviewedBy: "wallet:auto",
        reviewedAt: new Date(),
      },
    });

    await tx.walletTransaction.create({
      data: {
        telegramUserId: tgUserId,
        type: "purchase",
        amountToman: -amountToman,
        balanceAfter: updatedTg.walletBalanceToman,
        description: `خرید اشتراک ${months} ماهه (${maxDevices} دستگاه) — ${orderCode}`,
        orderId: order.id,
      },
    });

    const { userRecord, plainPassword } = await provisionOrRenewVpnUserTx(
      tx,
      order,
      tgUser,
    );

    const updatedOrder = await tx.paymentOrder.update({
      where: { id: order.id },
      data: { userId: userRecord.id },
    });

    const referralNotice = await grantReferralRewardTx(
      tx,
      cfg,
      updatedOrder,
      updatedTg,
    );

    return {
      order: updatedOrder,
      user: userRecord,
      plainPassword,
      newWalletBalance: updatedTg.walletBalanceToman,
      referralNotice,
    };
  });

  await sendReferralRewardNotice(botToken, result.referralNotice);

  const sub = computeRemainingSubscription(result.user.expiresAt);
  return {
    orderCode: result.order.orderCode,
    username: result.user.username,
    plainPassword: result.plainPassword,
    accountHash: result.user.accountHash,
    expiresAt: result.user.expiresAt,
    remainingDays: sub.remainingDays,
    amountToman: result.order.amountToman,
    newWalletBalance: result.newWalletBalance,
  };
}

export async function approvePaymentOrder(
  orderId: string,
  reviewerLabel: string,
): Promise<{
  orderCode: string;
  orderType: string;
  username: string | null;
  expiresAt: Date | null;
  remainingDays: number | null;
  newWalletBalance?: number;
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

    const claimed = await tx.paymentOrder.updateMany({
      where: { id: orderId, status: "pending_review" },
      data: { status: "approving" },
    });
    if (claimed.count !== 1) {
      throw new Error("Order was already processed");
    }

    if (order.orderType === "wallet_topup") {
      const updatedTg = await tx.telegramUser.update({
        where: { id: order.telegramUserId },
        data: {
          walletBalanceToman: { increment: order.amountToman },
        },
      });

      await tx.walletTransaction.create({
        data: {
          telegramUserId: order.telegramUserId,
          type: "topup",
          amountToman: order.amountToman,
          balanceAfter: updatedTg.walletBalanceToman,
          description: `شارژ کیف پول — سفارش ${order.orderCode}`,
          orderId: order.id,
        },
      });

      const updatedOrder = await tx.paymentOrder.update({
        where: { id: order.id },
        data: {
          status: "approved",
          reviewedBy: reviewerLabel,
          reviewedAt: new Date(),
        },
      });

      return {
        kind: "wallet_topup" as const,
        order: updatedOrder,
        tgUser: order.telegramUser,
        newWalletBalance: updatedTg.walletBalanceToman,
        adminRefs: parseAdminMessageRefs(order.adminMessagesJson),
      };
    }

    // Subscription order
    if (order.walletUsedToman > 0) {
      const debited = await tx.telegramUser.updateMany({
        where: {
          id: order.telegramUserId,
          walletBalanceToman: { gte: order.walletUsedToman },
        },
        data: {
          walletBalanceToman: { decrement: order.walletUsedToman },
        },
      });
      if (debited.count !== 1) {
        throw new Error(
          "موجودی کیف پول کاربر کمتر از مبلغ رزروشده در این سفارش است.",
        );
      }

      const afterWallet = await tx.telegramUser.findUniqueOrThrow({
        where: { id: order.telegramUserId },
        select: { walletBalanceToman: true },
      });

      await tx.walletTransaction.create({
        data: {
          telegramUserId: order.telegramUserId,
          type: "purchase",
          amountToman: -order.walletUsedToman,
          balanceAfter: afterWallet.walletBalanceToman,
          description: `پرداخت ترکیبی از کیف پول — سفارش ${order.orderCode}`,
          orderId: order.id,
        },
      });
    }

    const { userRecord, plainPassword } = await provisionOrRenewVpnUserTx(
      tx,
      order,
      order.telegramUser,
    );

    const updatedOrder = await tx.paymentOrder.update({
      where: { id: order.id },
      data: {
        status: "approved",
        userId: userRecord.id,
        reviewedBy: reviewerLabel,
        reviewedAt: new Date(),
      },
    });

    const referralNotice = await grantReferralRewardTx(
      tx,
      cfg,
      updatedOrder,
      order.telegramUser,
    );

    return {
      kind: "subscription" as const,
      order: updatedOrder,
      tgUser: order.telegramUser,
      user: userRecord,
      plainPassword,
      referralNotice,
      adminRefs: parseAdminMessageRefs(order.adminMessagesJson),
    };
  });

  const tgDisplay = formatTgUserDisplay(result.tgUser);

  if (result.kind === "wallet_topup") {
    await updateAdminReceiptMessages(
      botToken,
      result.adminRefs,
      `✅ <b>شارژ کیف پول تأیید شد</b> (${escapeHtml(reviewerLabel)})`,
      {
        orderCode: result.order.orderCode,
        orderType: "wallet_topup",
        months: 0,
        maxDevices: 0,
        amountToman: result.order.amountToman,
        tgDisplay,
      },
    );

    if (botToken) {
      const msgLines = [
        `💰 <b>کیف پول شما با موفقیت شارژ شد!</b>`,
        `━━━━━━━━━━━━━━━`,
        `🧾 کد سفارش: <code>${escapeHtml(result.order.orderCode)}</code>`,
        `➕ مبلغ واریزی: <b>+${escapeHtml(formatToman(result.order.amountToman))}</b>`,
        `👛 موجودی فعلی: <b>${escapeHtml(formatToman(result.newWalletBalance))}</b>`,
      ];
      await tgApiCall(botToken, "sendMessage", {
        chat_id: result.tgUser.telegramId.toString(),
        text: msgLines.join("\n"),
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "🛒 خرید اشتراک با کیف پول", callback_data: "buy:start" },
              { text: "💰 کیف پول", callback_data: "wallet:show" },
            ],
            [{ text: "🏠 منوی اصلی", callback_data: "menu:home" }],
          ],
        },
      });
    }

    return {
      orderCode: result.order.orderCode,
      orderType: "wallet_topup",
      username: null,
      expiresAt: null,
      remainingDays: null,
      newWalletBalance: result.newWalletBalance,
    };
  }

  const sub = computeRemainingSubscription(result.user.expiresAt);

  await updateAdminReceiptMessages(
    botToken,
    result.adminRefs,
    `✅ <b>تأیید و فعال‌سازی شد</b> (${escapeHtml(reviewerLabel)})`,
    {
      orderCode: result.order.orderCode,
      orderType: "subscription",
      months: result.order.months,
      maxDevices: result.order.maxDevices,
      amountToman: result.order.amountToman,
      walletUsedToman: result.order.walletUsedToman,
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
      `━━━━━━━━━━━━━━━`,
      `🧾 کد سفارش: <code>${escapeHtml(result.order.orderCode)}</code>`,
      `📦 پلن: <b>${result.order.months} ماهه</b> | <b>${result.order.maxDevices} دستگاه هم‌زمان</b>`,
      `📊 حجم: <b>${quotaText}</b>`,
      `⏳ اعتبار: <b>${escapeHtml(formatRemainingDurationFa(result.user.expiresAt))}</b> (${escapeHtml(formatDateTime(result.user.expiresAt, "fa"))})`,
      `━━━━━━━━━━━━━━━`,
      `🔑 <b>اطلاعات ورود در اپلیکیشن:</b>`,
      `👤 نام کاربری: <code>${escapeHtml(result.user.username)}</code>`,
      `🔒 رمز عبور: <code>${escapeHtml(result.plainPassword)}</code>`,
      ...(result.user.accountHash
        ? [`🆔 کد ورود تک‌فیلدی (Hash): <code>${escapeHtml(result.user.accountHash)}</code>`]
        : []),
      `🌐 آدرس سرور API: <code>${escapeHtml(cfg.publicApiUrl)}</code>`,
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

  await sendReferralRewardNotice(botToken, result.referralNotice);

  return {
    orderCode: result.order.orderCode,
    orderType: "subscription",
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

  const tgDisplay = formatTgUserDisplay(order.telegramUser);

  await updateAdminReceiptMessages(
    botToken,
    parseAdminMessageRefs(order.adminMessagesJson),
    `❌ <b>رد شد</b> (${escapeHtml(reviewerLabel)})`,
    {
      orderCode: order.orderCode,
      orderType: order.orderType,
      months: order.months,
      maxDevices: order.maxDevices,
      amountToman: order.amountToman,
      walletUsedToman: order.walletUsedToman,
      tgDisplay,
      rejectReason: cleanReason,
    },
  );

  if (botToken) {
    const userMsg = [
      `❌ <b>متأسفانه پرداخت سفارش شما رد شد.</b>`,
      `━━━━━━━━━━━━━━━`,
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
          [
            {
              text:
                order.orderType === "wallet_topup"
                  ? "💰 شارژ مجدد کیف پول"
                  : "🛒 ثبت سفارش جدید",
              callback_data:
                order.orderType === "wallet_topup" ? "wallet:topup" : "buy:start",
            },
          ],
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

export async function refundPaymentOrder(
  orderId: string,
  reviewerLabel: string,
  options?: {
    reason?: string;
    creditWallet?: boolean;
    revokeSubscription?: boolean;
  },
): Promise<{
  orderCode: string;
  orderType: string;
  refundedAmountToman: number;
  newWalletBalance: number;
  revokedUserId: string | null;
}> {
  const cfg = await getOrCreateBotConfig();
  const botToken = getDecryptedBotToken(cfg);
  const creditWallet = options?.creditWallet ?? true;
  const revokeSubscription = options?.revokeSubscription ?? false;
  const cleanReason =
    options?.reason?.trim() || "استرداد وجه توسط مدیر سیستم انجام شد.";

  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.paymentOrder.findUnique({
      where: { id: orderId },
      include: {
        telegramUser: true,
        user: true,
      },
    });
    if (!order) {
      throw new Error("Order not found");
    }
    if (order.status !== "approved") {
      throw new Error(`Only approved orders can be refunded (status='${order.status}')`);
    }

    const claimed = await tx.paymentOrder.updateMany({
      where: { id: orderId, status: "approved" },
      data: { status: "refunding" },
    });
    if (claimed.count !== 1) {
      throw new Error("Order was already modified");
    }

    let refundedAmountToman = 0;
    let newWalletBalance = order.telegramUser.walletBalanceToman;
    let revokedUserId: string | null = null;

    if (order.orderType === "wallet_topup") {
      const deduct = Math.min(order.telegramUser.walletBalanceToman, order.amountToman);
      if (deduct > 0) {
        const updatedTg = await tx.telegramUser.update({
          where: { id: order.telegramUserId },
          data: { walletBalanceToman: { decrement: deduct } },
        });
        newWalletBalance = updatedTg.walletBalanceToman;
        await tx.walletTransaction.create({
          data: {
            telegramUserId: order.telegramUserId,
            type: "refund",
            amountToman: -deduct,
            balanceAfter: newWalletBalance,
            description: `برگشت شارژ کیف پول — سفارش ${order.orderCode}`,
            orderId: order.id,
          },
        });
      }
      refundedAmountToman = order.amountToman;
    } else {
      if (creditWallet) {
        refundedAmountToman = order.amountToman;
        const updatedTg = await tx.telegramUser.update({
          where: { id: order.telegramUserId },
          data: { walletBalanceToman: { increment: refundedAmountToman } },
        });
        newWalletBalance = updatedTg.walletBalanceToman;
        await tx.walletTransaction.create({
          data: {
            telegramUserId: order.telegramUserId,
            type: "refund",
            amountToman: refundedAmountToman,
            balanceAfter: newWalletBalance,
            description: `استرداد وجه به کیف پول — سفارش ${order.orderCode}`,
            orderId: order.id,
          },
        });
      } else {
        refundedAmountToman = order.amountToman;
      }

      if (revokeSubscription && order.userId && order.user) {
        const now = new Date();
        const rollbackMs = order.months * 30 * 86_400_000;
        const currentExp = order.user.expiresAt?.getTime() ?? null;
        const rolledExp =
          currentExp !== null ? new Date(currentExp - rollbackMs) : null;

        if (!rolledExp || rolledExp.getTime() <= now.getTime()) {
          await tx.user.update({
            where: { id: order.userId },
            data: { status: 0, expiresAt: now },
          });
          await tx.userSession.updateMany({
            where: { userId: order.userId, revokedAt: null },
            data: { revokedAt: now },
          });
          revokedUserId = order.userId;
        } else {
          await tx.user.update({
            where: { id: order.userId },
            data: { expiresAt: rolledExp },
          });
        }
      }
    }

    const updatedOrder = await tx.paymentOrder.update({
      where: { id: order.id },
      data: {
        status: "refunded",
        refundedAt: new Date(),
        refundedBy: reviewerLabel,
        refundReason: cleanReason,
      },
    });

    return {
      order: updatedOrder,
      tgUser: order.telegramUser,
      vpnUsername: order.user?.username ?? null,
      refundedAmountToman,
      newWalletBalance,
      revokedUserId,
      adminRefs: parseAdminMessageRefs(order.adminMessagesJson),
    };
  });

  await updateAdminReceiptMessages(
    botToken,
    result.adminRefs,
    `↩️ <b>بازگشت وجه (Refund) انجام شد</b> (${escapeHtml(reviewerLabel)})`,
    {
      orderCode: result.order.orderCode,
      orderType: result.order.orderType,
      months: result.order.months,
      maxDevices: result.order.maxDevices,
      amountToman: result.order.amountToman,
      walletUsedToman: result.order.walletUsedToman,
      tgDisplay: formatTgUserDisplay(result.tgUser),
      vpnUsername: result.vpnUsername,
      refundReason: cleanReason,
    },
  );

  if (botToken) {
    const isTopup = result.order.orderType === "wallet_topup";
    const lines = [
      `↩️ <b>سفارش شما استرداد (Refund) شد</b>`,
      `━━━━━━━━━━━━━━━`,
      `🧾 کد سفارش: <code>${escapeHtml(result.order.orderCode)}</code>`,
      `💵 مبلغ سفارش: <b>${escapeHtml(formatToman(result.refundedAmountToman))}</b>`,
      isTopup
        ? `👛 شارژ مربوطه از کیف پول کسر شد.`
        : creditWallet
          ? `✅ مبلغ به کیف پول شما بازگردانده شد.`
          : `🏦 استرداد به‌صورت مستقیم انجام شد.`,
      `👛 موجودی فعلی کیف پول: <b>${escapeHtml(formatToman(result.newWalletBalance))}</b>`,
      ...(result.revokedUserId
        ? [`⛔️ اشتراک مربوط به این سفارش غیرفعال شد.`]
        : []),
      `📝 توضیحات: ${escapeHtml(cleanReason)}`,
    ];

    await tgApiCall(botToken, "sendMessage", {
      chat_id: result.tgUser.telegramId.toString(),
      text: lines.join("\n"),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "💰 مشاهده کیف پول", callback_data: "wallet:show" },
            { text: "🏠 منوی اصلی", callback_data: "menu:home" },
          ],
        ],
      },
    });
  }

  return {
    orderCode: result.order.orderCode,
    orderType: result.order.orderType,
    refundedAmountToman: result.refundedAmountToman,
    newWalletBalance: result.newWalletBalance,
    revokedUserId: result.revokedUserId,
  };
}
