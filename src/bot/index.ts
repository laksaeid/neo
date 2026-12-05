import fs from "node:fs";
import path from "node:path";
import type { BotConfig } from "@prisma/client";
import { Bot, type Context, InlineKeyboard } from "grammy";
import {
  calculatePlanPrice,
  DEVICE_TIERS,
  formatCardNumber,
  formatToman,
  isValidDeviceTier,
  isValidPeriod,
  PERIOD_DISCOUNT_LABEL,
  renderProgressBar,
  SUBSCRIPTION_PERIODS,
  type DeviceTier,
  type SubscriptionPeriod,
} from "../lib/bot-pricing";
import { decryptSecret, randomHex } from "../lib/crypto";
import {
  computeRemainingSubscription,
  formatBytes,
  formatDateTime,
  formatRemainingDurationFa,
} from "../lib/format";
import {
  approvePaymentOrder,
  bindReferralCode,
  ensureTelegramReferralCode,
  getDecryptedBotToken,
  getEffectiveAdminIds,
  getEffectivePayableToman,
  getOrCreateBotConfig,
  getReferralStats,
  paySubscriptionWithWallet,
  rejectPaymentOrder,
  type AdminMessageRef,
} from "../lib/payment-service";
import { prisma } from "../lib/prisma";

const DIVIDER = "━━━━━━━━━━━━━━━";

function loadLocalEnv(): void {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadLocalEnv();

function esc(text: string | null | undefined): string {
  return (text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function faNum(n: number): string {
  return new Intl.NumberFormat("fa-IR").format(n);
}

function normalizeDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[,،\s_]+/g, "");
}

function getTgDisplay(tg: {
  tgUsername: string | null;
  firstName: string | null;
  telegramId: bigint;
}): string {
  if (tg.tgUsername) return `@${tg.tgUsername}`;
  if (tg.firstName) return `${tg.firstName} (${tg.telegramId.toString()})`;
  return tg.telegramId.toString();
}

async function upsertTelegramUser(ctx: Context) {
  const from = ctx.from;
  if (!from) throw new Error("Missing ctx.from");

  const tid = BigInt(from.id);
  const tgUser = await prisma.telegramUser.upsert({
    where: { telegramId: tid },
    update: {
      tgUsername: from.username ?? null,
      firstName: from.first_name ?? null,
      lastName: from.last_name ?? null,
    },
    create: {
      telegramId: tid,
      tgUsername: from.username ?? null,
      firstName: from.first_name ?? null,
      lastName: from.last_name ?? null,
    },
    include: { user: true },
  });

  if (!tgUser.referralCode) {
    const code = await ensureTelegramReferralCode(tgUser.id);
    tgUser.referralCode = code;
  }

  return tgUser;
}

async function isAdminCaller(ctx: Context, cfg: BotConfig): Promise<boolean> {
  if (!ctx.from) return false;
  const admins = getEffectiveAdminIds(cfg);
  return admins.includes(String(ctx.from.id));
}

async function sendOrEdit(
  ctx: Context,
  text: string,
  reply_markup: InlineKeyboard,
): Promise<void> {
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.editMessageText(text, {
        parse_mode: "HTML",
        reply_markup,
      });
      return;
    } catch {
      // Fallback to reply when message cannot be edited (e.g. photo caption)
    }
  }
  await ctx.reply(text, {
    parse_mode: "HTML",
    reply_markup,
  });
}

async function clearFlowAndPendingOrder(
  tgUser: Awaited<ReturnType<typeof upsertTelegramUser>>,
): Promise<boolean> {
  let cancelledOrder = false;
  if (tgUser.flowState?.startsWith("awaiting_receipt:")) {
    const orderId = tgUser.flowState.slice("awaiting_receipt:".length);
    const updated = await prisma.paymentOrder.updateMany({
      where: {
        id: orderId,
        telegramUserId: tgUser.id,
        status: "pending_receipt",
      },
      data: { status: "cancelled" },
    });
    cancelledOrder = updated.count > 0;
  }
  if (tgUser.flowState !== null) {
    await prisma.telegramUser.update({
      where: { id: tgUser.id },
      data: { flowState: null },
    });
  }
  return cancelledOrder;
}

async function renderHomeMenu(
  ctx: Context,
  cfg: BotConfig,
  noticeLine?: string,
): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);
  if (tgUser.flowState) {
    await prisma.telegramUser.update({
      where: { id: tgUser.id },
      data: { flowState: null },
    });
  }

  const walletStr = esc(formatToman(tgUser.walletBalanceToman));
  const statusLines: string[] = [];

  if (tgUser.user) {
    const user = tgUser.user;
    const sub = computeRemainingSubscription(user.expiresAt);
    const activeSessions = await prisma.userSession.count({
      where: { userId: user.id, revokedAt: null },
    });

    if (user.status !== 1) {
      statusLines.push(`⛔️ وضعیت اشتراک: <b>غیرفعال</b>`);
    } else if (sub.remainingDays === 0) {
      statusLines.push(`🔴 وضعیت اشتراک: <b>منقضی‌شده</b>`);
    } else {
      statusLines.push(`🟢 وضعیت اشتراک: <b>فعال</b>`);
    }

    statusLines.push(
      `⏳ اعتبار باقی‌مانده: <b>${esc(formatRemainingDurationFa(user.expiresAt))}</b>`,
    );

    if (user.trafficMax < BigInt(0)) {
      statusLines.push(
        `📊 حجم باقی‌مانده: <b>نامحدود</b> (مصرف: ${esc(formatBytes(user.trafficUsed))})`,
      );
    } else {
      const remBytes =
        user.trafficMax > user.trafficUsed
          ? user.trafficMax - user.trafficUsed
          : BigInt(0);
      statusLines.push(
        `📊 حجم باقی‌مانده: <b>${esc(formatBytes(remBytes))}</b> از ${esc(formatBytes(user.trafficMax))}`,
      );
    }

    statusLines.push(
      `📱 دستگاه‌های فعال: <b>${faNum(activeSessions)} از ${faNum(user.maxDevices)}</b>`,
    );
  } else {
    statusLines.push(`⚪️ اشتراک: <b>هنوز اشتراک فعالی ندارید</b>`);
  }

  statusLines.push(`👛 موجودی کیف پول: <b>${walletStr}</b>`);

  const name = esc(ctx.from?.first_name || "دوست عزیز");
  const lines = [
    ...(noticeLine ? [noticeLine, ""] : []),
    `🛡 <b>پنل کاربری Windscribe VPN</b>`,
    `سلام <b>${name}</b> عزیز، خوش آمدید!`,
    DIVIDER,
    ...statusLines,
    DIVIDER,
    `👇 از منوی زیر گزینه مورد نظر را انتخاب کنید:`,
  ];

  const kb = new InlineKeyboard()
    .text(
      tgUser.user ? "🛒 تمدید / ارتقای اشتراک" : "🛒 خرید اشتراک جدید",
      "buy:start",
    )
    .row()
    .text("👤 پروفایل و اعتبار", "profile:show")
    .text(`💰 کیف پول`, "wallet:show")
    .row()
    .text("🎁 دعوت از دوستان", "referral:show")
    .text("🧾 سوابق پرداخت", "orders:list")
    .row()
    .text("📱 دانلود و راهنما", "guide:show")
    .text("💬 پشتیبانی", "support:show");

  if (await isAdminCaller(ctx, cfg)) {
    kb.row().text("🛠 پنل مدیریت", "admin:home");
  }

  await sendOrEdit(ctx, lines.join("\n"), kb);
}

async function renderProfile(ctx: Context, cfg: BotConfig): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);
  const user = tgUser.user;
  const refStats = await getReferralStats(tgUser.id);

  if (!user) {
    const kb = new InlineKeyboard()
      .text("🛒 خرید اشتراک", "buy:start")
      .text("💰 کیف پول", "wallet:show")
      .row()
      .text("🎁 دعوت از دوستان", "referral:show")
      .text("🏠 منوی اصلی", "menu:home");

    await sendOrEdit(
      ctx,
      [
        `👤 <b>پروفایل و اعتبار حساب</b>`,
        DIVIDER,
        `📌 وضعیت اشتراک: <b>بدون اشتراک فعال</b>`,
        `👛 موجودی کیف پول: <b>${esc(formatToman(tgUser.walletBalanceToman))}</b>`,
        `🎁 دعوت‌های موفق: <b>${faNum(refStats.invitedCount)} نفر</b> (درآمد: ${esc(formatToman(refStats.totalEarnedToman))})`,
        DIVIDER,
        `برای دریافت اکانت اختصاصی VPN، روی «🛒 خرید اشتراک» کلیک کنید:`,
      ].join("\n"),
      kb,
    );
    return;
  }

  const activeSessions = await prisma.userSession.count({
    where: { userId: user.id, revokedAt: null },
  });
  const sub = computeRemainingSubscription(user.expiresAt);

  let statusLine = "🟢 فعال";
  if (user.status !== 1) statusLine = "⛔️ غیرفعال";
  else if (sub.remainingDays === 0) statusLine = "🔴 منقضی‌شده";

  const remainingTimeText =
    sub.remainingDays === null
      ? "نامحدود"
      : `${formatRemainingDurationFa(user.expiresAt)} (${formatDateTime(user.expiresAt, "fa")})`;

  const usedNum = Number(user.trafficUsed);
  const maxNum = user.trafficMax < BigInt(0) ? -1 : Number(user.trafficMax);
  const remainingBytes = maxNum < 0 ? -1 : Math.max(0, maxNum - usedNum);
  const trafficRemainingText =
    maxNum < 0
      ? `نامحدود (مصرف تاکنون: ${formatBytes(usedNum)})`
      : `${formatBytes(remainingBytes)} باقی‌مانده از ${formatBytes(maxNum)} (${renderProgressBar(usedNum, maxNum)})`;

  const remainingDevices = Math.max(0, user.maxDevices - activeSessions);

  let plainPass = "—";
  if (tgUser.vpnPasswordEnc) {
    try {
      plainPass = decryptSecret(tgUser.vpnPasswordEnc);
    } catch {
      plainPass = "—";
    }
  }

  const lines = [
    `👤 <b>پروفایل اشتراک و اعتبار باقی‌مانده</b>`,
    DIVIDER,
    `📌 وضعیت اکانت: <b>${statusLine}</b>`,
    `⏳ زمان باقی‌مانده: <b>${esc(remainingTimeText)}</b>`,
    `📊 حجم باقی‌مانده: <b>${esc(trafficRemainingText)}</b>`,
    `📱 ظرفیت دستگاه: <b>${faNum(activeSessions)} فعال / ${faNum(user.maxDevices)} مجاز</b> (${faNum(remainingDevices)} ظرفیت آزاد)`,
    DIVIDER,
    `👛 موجودی کیف پول: <b>${esc(formatToman(tgUser.walletBalanceToman))}</b>`,
    `🎁 زیرمجموعه‌ها: <b>${faNum(refStats.invitedCount)} نفر</b> | درآمد: <b>${esc(formatToman(refStats.totalEarnedToman))}</b>`,
    DIVIDER,
    `🔑 <b>اطلاعات ورود در اپلیکیشن (لمس برای کپی):</b>`,
    `👤 نام کاربری: <code>${esc(user.username)}</code>`,
    `🔒 رمز عبور: <code>${esc(plainPass)}</code>`,
    ...(user.accountHash
      ? [`🆔 کد ورود تک‌فیلدی: <code>${esc(user.accountHash)}</code>`]
      : []),
    `🌐 آدرس سرور API: <code>${esc(cfg.publicApiUrl)}</code>`,
  ];

  const kb = new InlineKeyboard()
    .text("🔄 بروزرسانی", "profile:show")
    .text("🛒 تمدید / ارتقا", "buy:start")
    .row()
    .text("💰 کیف پول", "wallet:show")
    .text("🎁 دعوت دوستان", "referral:show")
    .row()
    .text("📱 راهنمای اتصال", "guide:show")
    .text("🏠 منوی اصلی", "menu:home");

  await sendOrEdit(ctx, lines.join("\n"), kb);
}

async function renderPeriodSelector(ctx: Context, cfg: BotConfig): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);
  const kb = new InlineKeyboard();
  for (const months of SUBSCRIPTION_PERIODS) {
    const discount = PERIOD_DISCOUNT_LABEL[months];
    const fromPrice = formatToman(calculatePlanPrice(cfg.basePriceToman, months, 1));
    const label = discount
      ? `📅 ${faNum(months)} ماهه (${discount}) — از ${fromPrice}`
      : `📅 ${faNum(months)} ماهه — از ${fromPrice}`;
    kb.text(label, `buy:period:${months}`).row();
  }
  kb.text("❌ لغو خرید", "buy:abort").text("🏠 منوی اصلی", "menu:home");

  await sendOrEdit(
    ctx,
    [
      `🛒 <b>خرید اشتراک — مرحله ۱ از ۳</b>`,
      DIVIDER,
      `مدت زمان اشتراک مورد نظر خود را انتخاب کنید:`,
      `👛 موجودی کیف پول شما: <b>${esc(formatToman(tgUser.walletBalanceToman))}</b>`,
    ].join("\n"),
    kb,
  );
}

async function renderDeviceSelector(
  ctx: Context,
  cfg: BotConfig,
  months: SubscriptionPeriod,
): Promise<void> {
  const kb = new InlineKeyboard();
  for (const devices of DEVICE_TIERS) {
    const price = calculatePlanPrice(cfg.basePriceToman, months, devices);
    const label = `👥 ${faNum(devices)} کاربره (دستگاه هم‌زمان) — ${formatToman(price)}`;
    kb.text(label, `buy:plan:${months}:${devices}`).row();
  }
  kb.text("🔙 تغییر مدت", "buy:start").text("❌ لغو خرید", "buy:abort");

  await sendOrEdit(
    ctx,
    [
      `📱 <b>انتخاب تعداد دستگاه — مرحله ۲ از ۳</b>`,
      DIVIDER,
      `📅 مدت انتخاب‌شده: <b>${faNum(months)} ماهه</b>`,
      `📊 حجم ترافیک: <b>${cfg.defaultTrafficGb < 0 ? "نامحدود" : `${faNum(cfg.defaultTrafficGb)} گیگابایت`}</b>`,
      DIVIDER,
      `تعداد کاربر / دستگاه هم‌زمان را انتخاب کنید:`,
    ].join("\n"),
    kb,
  );
}

async function renderPaymentMethodSelector(
  ctx: Context,
  cfg: BotConfig,
  months: SubscriptionPeriod,
  maxDevices: DeviceTier,
): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);
  const totalPrice = calculatePlanPrice(cfg.basePriceToman, months, maxDevices);
  const walletBalance = tgUser.walletBalanceToman;

  const kb = new InlineKeyboard();
  if (walletBalance >= totalPrice) {
    kb.text(
      `⚡ پرداخت آنی با کیف پول (${formatToman(totalPrice)})`,
      `buy:paywallet:${months}:${maxDevices}`,
    ).row();
    kb.text("💳 پرداخت با کارت به کارت", `buy:card:${months}:${maxDevices}:0`).row();
  } else if (walletBalance > 0) {
    const remainder = totalPrice - walletBalance;
    kb.text(
      `👛 کسر از کیف پول + کارت به کارت (مابقی: ${formatToman(remainder)})`,
      `buy:card:${months}:${maxDevices}:1`,
    ).row();
    kb.text(
      `💳 پرداخت کامل کارت به کارت (${formatToman(totalPrice)})`,
      `buy:card:${months}:${maxDevices}:0`,
    ).row();
  } else {
    kb.text(
      `💳 پرداخت کارت به کارت (${formatToman(totalPrice)})`,
      `buy:card:${months}:${maxDevices}:0`,
    ).row();
    kb.text("➕ شارژ کیف پول", "wallet:topup").row();
  }

  kb.text("🔙 تغییر دستگاه", `buy:period:${months}`).text("❌ لغو خرید", "buy:abort");

  const walletHint =
    walletBalance >= totalPrice
      ? "✅ موجودی کیف پول شما برای فعال‌سازی آنی کافی است."
      : walletBalance > 0
        ? `💡 می‌توانید ${formatToman(walletBalance)} از کیف پول کسر و فقط مابقی (${formatToman(totalPrice - walletBalance)}) را کارت به کارت کنید.`
        : "برای پرداخت مستقیم یا شارژ کیف پول از گزینه‌های زیر استفاده کنید.";

  await sendOrEdit(
    ctx,
    [
      `💳 <b>انتخاب روش پرداخت — مرحله ۳ از ۳</b>`,
      DIVIDER,
      `📦 پلن: <b>${faNum(months)} ماهه | ${faNum(maxDevices)} دستگاه</b>`,
      `📊 حجم: <b>${cfg.defaultTrafficGb < 0 ? "نامحدود" : `${faNum(cfg.defaultTrafficGb)} گیگابایت`}</b>`,
      `💰 مبلغ کل: <b>${esc(formatToman(totalPrice))}</b>`,
      `👛 موجودی کیف پول: <b>${esc(formatToman(walletBalance))}</b>`,
      DIVIDER,
      walletHint,
    ].join("\n"),
    kb,
  );
}

async function createAndShowSubscriptionInvoice(
  ctx: Context,
  cfg: BotConfig,
  months: SubscriptionPeriod,
  maxDevices: DeviceTier,
  useWallet: boolean,
): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);

  if (!cfg.cardNumber.trim()) {
    await sendOrEdit(
      ctx,
      "⚠️ شماره کارت بانکی هنوز در پنل ادمین ثبت نشده است. لطفاً با پشتیبانی تماس بگیرید.",
      new InlineKeyboard()
        .text("💬 پشتیبانی", "support:show")
        .text("❌ لغو خرید", "buy:abort"),
    );
    return;
  }

  const totalPrice = calculatePlanPrice(cfg.basePriceToman, months, maxDevices);
  const walletUsedToman = useWallet
    ? Math.min(tgUser.walletBalanceToman, Math.max(0, totalPrice - 1000))
    : 0;
  const payableToman = Math.max(0, totalPrice - walletUsedToman);
  const orderCode = `WS-${randomHex(3).toUpperCase()}`;

  const order = await prisma.paymentOrder.create({
    data: {
      orderCode,
      orderType: "subscription",
      telegramUserId: tgUser.id,
      userId: tgUser.userId,
      months,
      maxDevices,
      trafficGb: cfg.defaultTrafficGb,
      amountToman: totalPrice,
      walletUsedToman,
      payableToman,
      isRenewal: Boolean(tgUser.userId),
      status: "pending_receipt",
    },
  });

  await prisma.telegramUser.update({
    where: { id: tgUser.id },
    data: { flowState: `awaiting_receipt:${order.id}` },
  });

  const formattedCard = formatCardNumber(cfg.cardNumber);
  const quotaText =
    cfg.defaultTrafficGb < 0 ? "نامحدود" : `${faNum(cfg.defaultTrafficGb)} گیگابایت`;

  const lines = [
    `🧾 <b>پیش‌فاکتور سفارش ${esc(order.orderCode)}</b>`,
    DIVIDER,
    `📦 پلن: <b>${faNum(months)} ماهه | ${faNum(maxDevices)} دستگاه هم‌زمان</b>`,
    `📊 حجم: <b>${quotaText}</b>`,
    `🏷 مبلغ کل پلن: <b>${esc(formatToman(totalPrice))}</b>`,
    ...(walletUsedToman > 0
      ? [`👛 کسر از کیف پول (در زمان تأیید): <b>-${esc(formatToman(walletUsedToman))}</b>`]
      : []),
    `💳 مبلغ قابل واریز به کارت: <b>${esc(formatToman(payableToman))}</b>`,
    DIVIDER,
    `🏦 بانک: <b>${esc(cfg.bankName || "—")}</b>`,
    `👤 به نام: <b>${esc(cfg.cardHolderName || "—")}</b>`,
    `🔢 شماره کارت (لمس برای کپی):`,
    `<code>${esc(formattedCard)}</code>`,
    DIVIDER,
    `📤 <b>پس از واریز، تصویر فیش یا کد پیگیری را همینجا ارسال کنید.</b>`,
    `برای انصراف می‌توانید دکمه زیر یا دستور /cancel را بزنید.`,
  ];

  const kb = new InlineKeyboard()
    .text("❌ لغو سفارش", `buy:cancel:${order.id}`)
    .text("🔙 تغییر روش پرداخت", `buy:plan:${months}:${maxDevices}`);

  await sendOrEdit(ctx, lines.join("\n"), kb);
}

async function createAndShowTopupInvoice(
  ctx: Context,
  cfg: BotConfig,
  tgUser: Awaited<ReturnType<typeof upsertTelegramUser>>,
  amountToman: number,
): Promise<void> {
  if (!cfg.cardNumber.trim()) {
    await sendOrEdit(
      ctx,
      "⚠️ شماره کارت بانکی هنوز در پنل ادمین ثبت نشده است. لطفاً با پشتیبانی تماس بگیرید.",
      new InlineKeyboard()
        .text("💬 پشتیبانی", "support:show")
        .text("🏠 منوی اصلی", "menu:home"),
    );
    return;
  }

  const orderCode = `WL-${randomHex(3).toUpperCase()}`;
  const order = await prisma.paymentOrder.create({
    data: {
      orderCode,
      orderType: "wallet_topup",
      telegramUserId: tgUser.id,
      months: 0,
      maxDevices: 0,
      trafficGb: -1,
      amountToman,
      walletUsedToman: 0,
      payableToman: amountToman,
      isRenewal: false,
      status: "pending_receipt",
    },
  });

  await prisma.telegramUser.update({
    where: { id: tgUser.id },
    data: { flowState: `awaiting_receipt:${order.id}` },
  });

  const formattedCard = formatCardNumber(cfg.cardNumber);
  const lines = [
    `💰 <b>پیش‌فاکتور شارژ کیف پول (${esc(order.orderCode)})</b>`,
    DIVIDER,
    `💵 مبلغ شارژ: <b>${esc(formatToman(amountToman))}</b>`,
    `👛 موجودی فعلی: <b>${esc(formatToman(tgUser.walletBalanceToman))}</b>`,
    DIVIDER,
    `🏦 بانک: <b>${esc(cfg.bankName || "—")}</b>`,
    `👤 به نام: <b>${esc(cfg.cardHolderName || "—")}</b>`,
    `🔢 شماره کارت (لمس برای کپی):`,
    `<code>${esc(formattedCard)}</code>`,
    DIVIDER,
    `📤 <b>تصویر فیش یا کد پیگیری واریز را همینجا ارسال کنید.</b>`,
  ];

  const kb = new InlineKeyboard()
    .text("❌ لغو شارژ", `buy:cancel:${order.id}`)
    .text("🔙 تغییر مبلغ", "wallet:topup");

  await sendOrEdit(ctx, lines.join("\n"), kb);
}

async function renderWalletMenu(ctx: Context): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);
  if (tgUser.flowState) {
    await prisma.telegramUser.update({
      where: { id: tgUser.id },
      data: { flowState: null },
    });
  }

  const txns = await prisma.walletTransaction.findMany({
    where: { telegramUserId: tgUser.id },
    orderBy: { createdAt: "desc" },
    take: 8,
  });

  const typeLabel: Record<string, string> = {
    topup: "➕ شارژ حساب",
    purchase: "🛒 خرید اشتراک",
    referral_reward: "🎁 پاداش دعوت",
    refund: "↩️ استرداد وجه",
    admin_adjust: "🛠 اصلاح مدیر",
  };

  const lines = [
    `💰 <b>کیف پول من</b>`,
    DIVIDER,
    `👛 موجودی قابل استفاده: <b>${esc(formatToman(tgUser.walletBalanceToman))}</b>`,
    `🎁 کل درآمد از دعوت‌ها: <b>${esc(formatToman(tgUser.referralEarnedToman))}</b>`,
    DIVIDER,
    `📜 <b>آخرین تراکنش‌ها:</b>`,
  ];

  if (txns.length === 0) {
    lines.push("• هنوز تراکنشی ثبت نشده است.");
  } else {
    for (const tx of txns) {
      const sign = tx.amountToman >= 0 ? "+" : "-";
      lines.push(
        `• ${typeLabel[tx.type] || tx.type}: <b>${sign}${esc(formatToman(Math.abs(tx.amountToman)))}</b>`,
      );
      lines.push(`   ↳ ${esc(tx.description)}`);
    }
  }

  const kb = new InlineKeyboard()
    .text("➕ شارژ کیف پول (کارت به کارت)", "wallet:topup")
    .row()
    .text("🛒 خرید اشتراک", "buy:start")
    .text("🎁 دعوت از دوستان", "referral:show")
    .row()
    .text("🏠 منوی اصلی", "menu:home");

  await sendOrEdit(ctx, lines.join("\n"), kb);
}

async function renderWalletTopupSelector(
  ctx: Context,
  cfg: BotConfig,
): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);
  const presets = [125_000, 200_000, 350_000, 500_000, 1_000_000].filter(
    (a) => a >= cfg.minTopupToman,
  );

  const kb = new InlineKeyboard();
  for (let i = 0; i < presets.length; i += 2) {
    const a = presets[i];
    kb.text(`💵 ${formatToman(a)}`, `wallet:topup:amt:${a}`);
    if (i + 1 < presets.length) {
      const b = presets[i + 1];
      kb.text(`💵 ${formatToman(b)}`, `wallet:topup:amt:${b}`);
    }
    kb.row();
  }
  kb.text("✏️ ورود مبلغ دلخواه", "wallet:topup:custom")
    .row()
    .text("❌ انصراف", "wallet:show")
    .text("🏠 منوی اصلی", "menu:home");

  await sendOrEdit(
    ctx,
    [
      `➕ <b>شارژ کیف پول</b>`,
      DIVIDER,
      `👛 موجودی فعلی: <b>${esc(formatToman(tgUser.walletBalanceToman))}</b>`,
      `📌 حداقل مبلغ شارژ: <b>${esc(formatToman(cfg.minTopupToman))}</b>`,
      DIVIDER,
      `مبلغ مورد نظر برای شارژ را انتخاب کنید یا مبلغ دلخواه بنویسید:`,
    ].join("\n"),
    kb,
  );
}

async function renderReferralMenu(
  ctx: Context,
  cfg: BotConfig,
): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);
  if (tgUser.flowState) {
    await prisma.telegramUser.update({
      where: { id: tgUser.id },
      data: { flowState: null },
    });
  }

  const stats = await getReferralStats(tgUser.id);
  const botUsername = ctx.me?.username;
  const inviteLink = botUsername
    ? `https://t.me/${botUsername}?start=ref_${stats.referralCode}`
    : null;

  const lines = [
    `🎁 <b>دعوت از دوستان و کسب درآمد</b>`,
    DIVIDER,
    `با دعوت دوستان خود، به ازای خرید موفق هر نفر <b>${esc(formatToman(cfg.referralRewardToman))}</b> مستقیم به کیف پول شما واریز می‌شود!`,
    DIVIDER,
    `👥 تعداد دعوت‌شدگان: <b>${faNum(stats.invitedCount)} نفر</b>`,
    `🛍 تعداد خریداران موفق: <b>${faNum(stats.buyersCount)} نفر</b>`,
    `💵 کل درآمد کسب‌شده: <b>${esc(formatToman(stats.totalEarnedToman))}</b>`,
    `👛 موجودی کیف پول: <b>${esc(formatToman(tgUser.walletBalanceToman))}</b>`,
    DIVIDER,
    `🎟 کد دعوت شما (لمس برای کپی): <code>${esc(stats.referralCode)}</code>`,
    ...(inviteLink
      ? [`🔗 لینک اختصاصی دعوت:`, `<code>${esc(inviteLink)}</code>`]
      : []),
  ];

  const kb = new InlineKeyboard();
  if (inviteLink) {
    const shareText = `با لینک زیر وارد ربات Windscribe VPN شو و اشتراک پرسرعت تهیه کن:`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(inviteLink)}&text=${encodeURIComponent(shareText)}`;
    kb.url("📤 اشتراک‌گذاری لینک دعوت", shareUrl).row();
  }
  if (!tgUser.referredById) {
    kb.text("🎟 ثبت کد معرف", "referral:enter").row();
  }
  kb.text("🔄 بروزرسانی آمار", "referral:show")
    .text("💰 کیف پول", "wallet:show")
    .row()
    .text("🏠 منوی اصلی", "menu:home");

  await sendOrEdit(ctx, lines.join("\n"), kb);
}

async function handleReceiptSubmission(
  ctx: Context,
  cfg: BotConfig,
  tgUser: Awaited<ReturnType<typeof upsertTelegramUser>>,
  orderId: string,
): Promise<void> {
  const msg = ctx.message;
  if (!msg) return;

  let photoFileId: string | null = null;
  if (msg.photo && msg.photo.length > 0) {
    photoFileId = msg.photo[msg.photo.length - 1].file_id;
  } else if (msg.document && msg.document.mime_type?.startsWith("image/")) {
    photoFileId = msg.document.file_id;
  }

  const captionOrText = (msg.caption || msg.text || "").trim() || null;
  if (!photoFileId && !captionOrText) {
    await ctx.reply(
      "⚠️ لطفاً تصویر فیش واریزی یا متن کد پیگیری را ارسال کنید (یا برای لغو /cancel بزنید).",
    );
    return;
  }

  const order = await prisma.paymentOrder.findUnique({
    where: { id: orderId },
  });
  if (
    !order ||
    order.telegramUserId !== tgUser.id ||
    order.status !== "pending_receipt"
  ) {
    await prisma.telegramUser.update({
      where: { id: tgUser.id },
      data: { flowState: null },
    });
    await ctx.reply("⚠️ این سفارش دیگر در انتظار فیش نیست.", {
      reply_markup: new InlineKeyboard().text("🏠 منوی اصلی", "menu:home"),
    });
    return;
  }

  const updatedOrder = await prisma.paymentOrder.update({
    where: { id: order.id },
    data: {
      status: "pending_review",
      receiptFileId: photoFileId,
      receiptText: captionOrText,
    },
  });

  await prisma.telegramUser.update({
    where: { id: tgUser.id },
    data: { flowState: null },
  });

  const isTopup = updatedOrder.orderType === "wallet_topup";
  await ctx.reply(
    [
      `✅ <b>فیش شما با موفقیت ثبت شد!</b>`,
      DIVIDER,
      `🧾 کد سفارش: <code>${esc(updatedOrder.orderCode)}</code>`,
      `⏳ وضعیت: <b>در انتظار بررسی ادمین</b>`,
      isTopup
        ? `به‌محض تأیید، مبلغ شارژ به کیف پول شما اضافه و اطلاع‌رسانی می‌شود.`
        : `به‌محض تأیید، اشتراک شما به‌صورت خودکار فعال و مشخصات اتصال ارسال می‌شود.`,
    ].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("🏠 منوی اصلی", "menu:home"),
    },
  );

  // Forward to all configured Telegram admins
  const admins = getEffectiveAdminIds(cfg);
  const tgDisplay = getTgDisplay(tgUser);
  const cardPayable = getEffectivePayableToman(updatedOrder);
  const adminCaption = [
    isTopup
      ? `💰 <b>درخواست تأیید شارژ کیف پول</b>`
      : `🔔 <b>درخواست تأیید پرداخت اشتراک</b>`,
    DIVIDER,
    `🧾 کد سفارش: <code>${esc(updatedOrder.orderCode)}</code>`,
    `👤 کاربر: ${esc(tgDisplay)}`,
    isTopup
      ? `💵 مبلغ شارژ: <b>${esc(formatToman(updatedOrder.amountToman))}</b>`
      : `📦 پلن: <b>${updatedOrder.months} ماهه</b> | <b>${updatedOrder.maxDevices} دستگاه</b> (${updatedOrder.isRenewal ? "تمدید" : "جدید"})`,
    ...(!isTopup && updatedOrder.walletUsedToman > 0
      ? [
          `🏷 کل فاکتور: <b>${esc(formatToman(updatedOrder.amountToman))}</b>`,
          `👛 کسر از کیف پول: <b>${esc(formatToman(updatedOrder.walletUsedToman))}</b>`,
        ]
      : []),
    ...(!isTopup
      ? [`💳 مبلغ کارت به کارت: <b>${esc(formatToman(cardPayable))}</b>`]
      : []),
    ...(captionOrText ? [`📝 پیگیری: <code>${esc(captionOrText)}</code>`] : []),
  ].join("\n");

  const adminKb = new InlineKeyboard()
    .text("✅ تأیید و انجام", `admin:approve:${updatedOrder.id}`)
    .text("❌ رد کردن", `admin:reject:${updatedOrder.id}`);

  const adminMessages: AdminMessageRef[] = [];
  for (const chatId of admins) {
    try {
      if (photoFileId) {
        const sent = await ctx.api.sendPhoto(chatId, photoFileId, {
          caption: adminCaption,
          parse_mode: "HTML",
          reply_markup: adminKb,
        });
        adminMessages.push({
          chatId,
          messageId: sent.message_id,
          hasCaption: true,
        });
      } else {
        const sent = await ctx.api.sendMessage(chatId, adminCaption, {
          parse_mode: "HTML",
          reply_markup: adminKb,
        });
        adminMessages.push({
          chatId,
          messageId: sent.message_id,
          hasCaption: false,
        });
      }
    } catch (err) {
      console.error(`[bot] Failed notifying admin ${chatId}:`, err);
    }
  }

  if (adminMessages.length > 0) {
    await prisma.paymentOrder.update({
      where: { id: updatedOrder.id },
      data: { adminMessagesJson: adminMessages as unknown as object },
    });
  }
}

async function renderOrdersHistory(ctx: Context): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);
  const orders = await prisma.paymentOrder.findMany({
    where: { telegramUserId: tgUser.id },
    orderBy: { createdAt: "desc" },
    take: 10,
  });

  const statusMap: Record<string, string> = {
    pending_receipt: "⏳ در انتظار فیش",
    pending_review: "🔎 در حال بررسی",
    approved: "✅ تأیید شده",
    rejected: "❌ رد شده",
    cancelled: "🚫 لغوشده",
    refunded: "↩️ استرداد شده",
  };

  const lines = [`🧾 <b>سوابق سفارش‌ها و پرداخت‌ها</b>`, DIVIDER];
  if (orders.length === 0) {
    lines.push("هنوز سفارشی ثبت نکرده‌اید.");
  } else {
    for (const o of orders) {
      const planLabel =
        o.orderType === "wallet_topup"
          ? "شارژ کیف پول"
          : `${faNum(o.months)}م / ${faNum(o.maxDevices)}د`;
      lines.push(
        `• <code>${esc(o.orderCode)}</code> — ${planLabel} — <b>${esc(formatToman(o.amountToman))}</b> — ${statusMap[o.status] || o.status}`,
      );
      if (o.status === "rejected" && o.rejectReason) {
        lines.push(`   ↳ علت: ${esc(o.rejectReason)}`);
      }
      if (o.status === "refunded" && o.refundReason) {
        lines.push(`   ↳ استرداد: ${esc(o.refundReason)}`);
      }
    }
  }

  await sendOrEdit(
    ctx,
    lines.join("\n"),
    new InlineKeyboard()
      .text("🛒 خرید اشتراک", "buy:start")
      .text("💰 کیف پول", "wallet:show")
      .row()
      .text("🏠 منوی اصلی", "menu:home"),
  );
}

async function renderGuide(ctx: Context, cfg: BotConfig): Promise<void> {
  const lines = [
    `📱 <b>راهنمای دانلود و اتصال Windscribe Client</b>`,
    DIVIDER,
    `۱️⃣ اپلیکیشن اختصاصی را دانلود و نصب کنید:`,
    ...(cfg.androidDownloadUrl
      ? [`🤖 اندروید: ${esc(cfg.androidDownloadUrl)}`]
      : []),
    ...(cfg.windowsDownloadUrl
      ? [`💻 ویندوز: ${esc(cfg.windowsDownloadUrl)}`]
      : []),
    ...(!cfg.androidDownloadUrl && !cfg.windowsDownloadUrl
      ? [`(برای دریافت فایل نصبی با پشتیبانی تماس بگیرید)`]
      : []),
    "",
    `۲️⃣ در اپلیکیشن وارد بخش <b>Account / Settings</b> شوید.`,
    `۳️⃣ در فیلد <b>دامنه / سرور سفارشی API</b> آدرس زیر را ثبت کنید:`,
    `<code>${esc(cfg.publicApiUrl)}</code>`,
    "",
    `۴️⃣ با <b>نام کاربری و رمز عبور</b> (یا کد ورود تک‌فیلدی) که در بخش «👤 پروفایل» است وارد شوید و دکمه اتصال را بزنید!`,
  ];

  await sendOrEdit(
    ctx,
    lines.join("\n"),
    new InlineKeyboard()
      .text("👤 مشاهده پروفایل", "profile:show")
      .text("🏠 منوی اصلی", "menu:home"),
  );
}

async function renderSupport(ctx: Context, cfg: BotConfig): Promise<void> {
  const supportHandle = cfg.supportUsername.trim()
    ? cfg.supportUsername.trim().startsWith("@")
      ? cfg.supportUsername.trim()
      : `@${cfg.supportUsername.trim()}`
    : "پشتیبانی هنوز ثبت نشده است";

  const lines = [
    `💬 <b>پشتیبانی و ارتباط با ما</b>`,
    DIVIDER,
    `🆔 آیدی پشتیبانی: ${esc(supportHandle)}`,
    ...(cfg.channelUsername.trim()
      ? [
          `📢 کانال اطلاع‌رسانی: ${esc(
            cfg.channelUsername.trim().startsWith("@")
              ? cfg.channelUsername.trim()
              : `@${cfg.channelUsername.trim()}`,
          )}`,
        ]
      : []),
    DIVIDER,
    `در صورت بروز مشکل در واریز، کیف پول، استرداد وجه یا اتصال، کد سفارش خود را برای پشتیبانی ارسال کنید.`,
  ];

  await sendOrEdit(
    ctx,
    lines.join("\n"),
    new InlineKeyboard().text("🏠 منوی اصلی", "menu:home"),
  );
}

async function renderAdminHome(ctx: Context, cfg: BotConfig): Promise<void> {
  if (!(await isAdminCaller(ctx, cfg))) {
    await ctx.reply("⛔️ دسترسی محدود به ادمین.");
    return;
  }

  const [tgCount, activeUsers, pendingOrders, approvedAgg, refundedAgg] =
    await Promise.all([
      prisma.telegramUser.count(),
      prisma.user.count({ where: { status: 1 } }),
      prisma.paymentOrder.count({ where: { status: "pending_review" } }),
      prisma.paymentOrder.aggregate({
        where: { status: "approved" },
        _sum: { amountToman: true },
        _count: { id: true },
      }),
      prisma.paymentOrder.aggregate({
        where: { status: "refunded" },
        _sum: { amountToman: true },
        _count: { id: true },
      }),
    ]);

  const lines = [
    `🛠 <b>پنل مدیریت ربات</b>`,
    DIVIDER,
    `👥 کاربران تلگرام: <b>${faNum(tgCount)}</b>`,
    `🟢 اکانت‌های VPN فعال: <b>${faNum(activeUsers)}</b>`,
    `🔎 فیش‌های در انتظار تأیید: <b>${faNum(pendingOrders)}</b>`,
    `✅ سفارش‌های تأییدشده: <b>${faNum(approvedAgg._count.id)}</b>`,
    `💰 مجموع فروش: <b>${esc(formatToman(approvedAgg._sum.amountToman ?? 0))}</b>`,
    `↩️ سفارش‌های مستردشده: <b>${faNum(refundedAgg._count.id)}</b> (${esc(formatToman(refundedAgg._sum.amountToman ?? 0))})`,
    `🎁 پاداش دعوت فعلی: <b>${esc(formatToman(cfg.referralRewardToman))}</b>`,
  ];

  const kb = new InlineKeyboard()
    .text(`🔎 بررسی فیش‌های در انتظار (${pendingOrders})`, "admin:pending")
    .row()
    .text("🔄 بروزرسانی آمار", "admin:home")
    .text("🏠 منوی اصلی", "menu:home");

  await sendOrEdit(ctx, lines.join("\n"), kb);
}

async function renderAdminPendingList(
  ctx: Context,
  cfg: BotConfig,
): Promise<void> {
  if (!(await isAdminCaller(ctx, cfg))) return;

  const orders = await prisma.paymentOrder.findMany({
    where: { status: "pending_review" },
    orderBy: { createdAt: "asc" },
    take: 10,
    include: { telegramUser: true },
  });

  if (orders.length === 0) {
    await sendOrEdit(
      ctx,
      "✅ هیچ فیش در انتظار تأییدی وجود ندارد.",
      new InlineKeyboard()
        .text("🔙 پنل ادمین", "admin:home")
        .text("🏠 منوی اصلی", "menu:home"),
    );
    return;
  }

  for (const o of orders) {
    const isTopup = o.orderType === "wallet_topup";
    const cardPayable = getEffectivePayableToman(o);
    const caption = [
      isTopup
        ? `💰 <b>شارژ کیف پول در انتظار تأیید</b>`
        : `🔎 <b>سفارش اشتراک در انتظار تأیید</b>`,
      `🧾 کد: <code>${esc(o.orderCode)}</code>`,
      `👤 کاربر: ${esc(getTgDisplay(o.telegramUser))}`,
      isTopup
        ? `💵 مبلغ: <b>${esc(formatToman(o.amountToman))}</b>`
        : `📦 پلن: <b>${o.months} ماهه</b> | <b>${o.maxDevices} دستگاه</b>`,
      ...(!isTopup && o.walletUsedToman > 0
        ? [`👛 کسر کیف پول: <b>${esc(formatToman(o.walletUsedToman))}</b>`]
        : []),
      ...(!isTopup
        ? [`💳 واریزی کارت: <b>${esc(formatToman(cardPayable))}</b>`]
        : []),
      ...(o.receiptText ? [`📝 پیگیری: <code>${esc(o.receiptText)}</code>`] : []),
    ].join("\n");

    const kb = new InlineKeyboard()
      .text("✅ تأیید و انجام", `admin:approve:${o.id}`)
      .text("❌ رد کردن", `admin:reject:${o.id}`);

    if (o.receiptFileId) {
      await ctx.replyWithPhoto(o.receiptFileId, {
        caption,
        parse_mode: "HTML",
        reply_markup: kb,
      });
    } else {
      await ctx.reply(caption, {
        parse_mode: "HTML",
        reply_markup: kb,
      });
    }
  }
}

function createBotInstance(token: string): Bot {
  const bot = new Bot(token);

  bot.catch((err) => {
    console.error("[bot] Error handling update:", err.error);
  });

  bot.command("start", async (ctx) => {
    const cfg = await getOrCreateBotConfig();
    const tgUser = await upsertTelegramUser(ctx);

    const payload = typeof ctx.match === "string" ? ctx.match.trim() : "";
    let notice: string | undefined;
    if (payload && !tgUser.referredById) {
      const bound = await bindReferralCode(tgUser.id, payload);
      if (bound.ok) {
        notice = `🎁 شما با دعوت <b>${esc(bound.referrerDisplay || "دوست خود")}</b> به ربات متصل شدید!`;
      }
    }

    await renderHomeMenu(ctx, cfg, notice);
  });

  bot.command("profile", async (ctx) => {
    const cfg = await getOrCreateBotConfig();
    await renderProfile(ctx, cfg);
  });

  bot.command("buy", async (ctx) => {
    const cfg = await getOrCreateBotConfig();
    await renderPeriodSelector(ctx, cfg);
  });

  bot.command("wallet", async (ctx) => {
    await renderWalletMenu(ctx);
  });

  bot.command("referral", async (ctx) => {
    const cfg = await getOrCreateBotConfig();
    await renderReferralMenu(ctx, cfg);
  });

  bot.command("cancel", async (ctx) => {
    const cfg = await getOrCreateBotConfig();
    const tgUser = await upsertTelegramUser(ctx);
    const hadOrder = await clearFlowAndPendingOrder(tgUser);
    await renderHomeMenu(
      ctx,
      cfg,
      hadOrder
        ? "🚫 سفارش در حال انجام لغو شد و به منوی اصلی بازگشتید."
        : "🚫 عملیات فعلی لغو شد.",
    );
  });

  bot.command("admin", async (ctx) => {
    const cfg = await getOrCreateBotConfig();
    await renderAdminHome(ctx, cfg);
  });

  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data;
    const cfg = await getOrCreateBotConfig();

    try {
      if (data === "menu:home") {
        await ctx.answerCallbackQuery();
        await renderHomeMenu(ctx, cfg);
        return;
      }

      if (data === "profile:show") {
        await ctx.answerCallbackQuery();
        await renderProfile(ctx, cfg);
        return;
      }

      if (data === "wallet:show") {
        await ctx.answerCallbackQuery();
        await renderWalletMenu(ctx);
        return;
      }

      if (data === "wallet:topup") {
        await ctx.answerCallbackQuery();
        await renderWalletTopupSelector(ctx, cfg);
        return;
      }

      if (data === "wallet:topup:custom") {
        const tgUser = await upsertTelegramUser(ctx);
        await prisma.telegramUser.update({
          where: { id: tgUser.id },
          data: { flowState: "awaiting_topup_amount" },
        });
        await ctx.answerCallbackQuery();
        await sendOrEdit(
          ctx,
          [
            `✏️ <b>مبلغ دلخواه شارژ کیف پول</b>`,
            DIVIDER,
            `لطفاً مبلغ مورد نظر خود را به <b>تومان</b> ارسال کنید.`,
            `📌 حداقل مبلغ مجاز: <b>${esc(formatToman(cfg.minTopupToman))}</b>`,
            `مثال: <code>250000</code>`,
          ].join("\n"),
          new InlineKeyboard()
            .text("❌ انصراف", "wallet:show")
            .text("🏠 منوی اصلی", "menu:home"),
        );
        return;
      }

      if (data.startsWith("wallet:topup:amt:")) {
        const amt = Number(data.slice("wallet:topup:amt:".length));
        if (!Number.isFinite(amt) || amt < cfg.minTopupToman || amt > 50_000_000) {
          await ctx.answerCallbackQuery({ text: "مبلغ نامعتبر است", show_alert: true });
          return;
        }
        const tgUser = await upsertTelegramUser(ctx);
        await ctx.answerCallbackQuery();
        await createAndShowTopupInvoice(ctx, cfg, tgUser, amt);
        return;
      }

      if (data === "referral:show") {
        await ctx.answerCallbackQuery();
        await renderReferralMenu(ctx, cfg);
        return;
      }

      if (data === "referral:enter") {
        const tgUser = await upsertTelegramUser(ctx);
        if (tgUser.referredById) {
          await ctx.answerCallbackQuery({
            text: "کد معرف قبلاً ثبت شده است.",
            show_alert: true,
          });
          return;
        }
        await prisma.telegramUser.update({
          where: { id: tgUser.id },
          data: { flowState: "awaiting_ref_code" },
        });
        await ctx.answerCallbackQuery();
        await sendOrEdit(
          ctx,
          [
            `🎟 <b>ثبت کد معرف</b>`,
            DIVIDER,
            `کد معرف دوست خود را ارسال کنید (مثلاً <code>REF1A2B3C</code>):`,
          ].join("\n"),
          new InlineKeyboard().text("❌ انصراف", "referral:show"),
        );
        return;
      }

      if (data === "orders:list") {
        await ctx.answerCallbackQuery();
        await renderOrdersHistory(ctx);
        return;
      }

      if (data === "guide:show") {
        await ctx.answerCallbackQuery();
        await renderGuide(ctx, cfg);
        return;
      }

      if (data === "support:show") {
        await ctx.answerCallbackQuery();
        await renderSupport(ctx, cfg);
        return;
      }

      if (data === "buy:start") {
        await ctx.answerCallbackQuery();
        await renderPeriodSelector(ctx, cfg);
        return;
      }

      if (data === "buy:abort") {
        const tgUser = await upsertTelegramUser(ctx);
        await clearFlowAndPendingOrder(tgUser);
        await ctx.answerCallbackQuery({ text: "فرآیند خرید لغو شد." });
        await renderHomeMenu(ctx, cfg, "🚫 خرید اشتراک لغو شد.");
        return;
      }

      if (data.startsWith("buy:period:")) {
        const m = Number(data.slice("buy:period:".length));
        if (!isValidPeriod(m)) {
          await ctx.answerCallbackQuery({ text: "دوره نامعتبر است", show_alert: true });
          return;
        }
        await ctx.answerCallbackQuery();
        await renderDeviceSelector(ctx, cfg, m);
        return;
      }

      if (data.startsWith("buy:plan:")) {
        const parts = data.split(":");
        const m = Number(parts[2]);
        const d = Number(parts[3]);
        if (!isValidPeriod(m) || !isValidDeviceTier(d)) {
          await ctx.answerCallbackQuery({ text: "پلن نامعتبر است", show_alert: true });
          return;
        }
        await ctx.answerCallbackQuery();
        await renderPaymentMethodSelector(ctx, cfg, m, d);
        return;
      }

      if (data.startsWith("buy:paywallet:")) {
        const parts = data.split(":");
        const m = Number(parts[2]);
        const d = Number(parts[3]);
        if (!isValidPeriod(m) || !isValidDeviceTier(d)) {
          await ctx.answerCallbackQuery({ text: "پلن نامعتبر است", show_alert: true });
          return;
        }
        const tgUser = await upsertTelegramUser(ctx);
        try {
          const res = await paySubscriptionWithWallet(tgUser.id, m, d);
          await ctx.answerCallbackQuery({ text: "✅ اشتراک بلافاصله فعال شد!" });
          const lines = [
            `🎉 <b>خرید آنی با کیف پول انجام شد!</b>`,
            DIVIDER,
            `🧾 کد سفارش: <code>${esc(res.orderCode)}</code>`,
            `📦 پلن: <b>${faNum(m)} ماهه | ${faNum(d)} دستگاه هم‌زمان</b>`,
            `💵 مبلغ کسرشده: <b>${esc(formatToman(res.amountToman))}</b>`,
            `👛 موجودی باقی‌مانده کیف پول: <b>${esc(formatToman(res.newWalletBalance))}</b>`,
            `⏳ اعتبار اشتراک: <b>${esc(formatRemainingDurationFa(res.expiresAt))}</b> (${esc(formatDateTime(res.expiresAt, "fa"))})`,
            DIVIDER,
            `🔑 <b>مشخصات ورود در اپلیکیشن:</b>`,
            `👤 نام کاربری: <code>${esc(res.username)}</code>`,
            `🔒 رمز عبور: <code>${esc(res.plainPassword)}</code>`,
            ...(res.accountHash
              ? [`🆔 کد ورود تک‌فیلدی: <code>${esc(res.accountHash)}</code>`]
              : []),
            `🌐 آدرس سرور API: <code>${esc(cfg.publicApiUrl)}</code>`,
          ];
          await sendOrEdit(
            ctx,
            lines.join("\n"),
            new InlineKeyboard()
              .text("👤 مشاهده پروفایل", "profile:show")
              .text("📱 راهنمای اتصال", "guide:show")
              .row()
              .text("🏠 منوی اصلی", "menu:home"),
          );
        } catch (err) {
          await ctx.answerCallbackQuery({
            text: err instanceof Error ? err.message : "خطا در پرداخت با کیف پول",
            show_alert: true,
          });
        }
        return;
      }

      if (data.startsWith("buy:card:")) {
        const parts = data.split(":");
        const m = Number(parts[2]);
        const d = Number(parts[3]);
        const useWallet = parts[4] === "1";
        if (!isValidPeriod(m) || !isValidDeviceTier(d)) {
          await ctx.answerCallbackQuery({ text: "پلن نامعتبر است", show_alert: true });
          return;
        }
        await ctx.answerCallbackQuery();
        await createAndShowSubscriptionInvoice(ctx, cfg, m, d, useWallet);
        return;
      }

      if (data.startsWith("buy:cancel:")) {
        const orderId = data.slice("buy:cancel:".length);
        const tgUser = await upsertTelegramUser(ctx);
        await prisma.paymentOrder.updateMany({
          where: { id: orderId, telegramUserId: tgUser.id, status: "pending_receipt" },
          data: { status: "cancelled" },
        });
        await prisma.telegramUser.update({
          where: { id: tgUser.id },
          data: { flowState: null },
        });
        await ctx.answerCallbackQuery({ text: "سفارش لغو شد." });
        await renderHomeMenu(ctx, cfg, "🚫 سفارش شما لغو شد.");
        return;
      }

      if (data === "admin:home") {
        if (!(await isAdminCaller(ctx, cfg))) {
          await ctx.answerCallbackQuery({ text: "دسترسی غیرمجاز", show_alert: true });
          return;
        }
        await ctx.answerCallbackQuery();
        await renderAdminHome(ctx, cfg);
        return;
      }

      if (data === "admin:pending") {
        if (!(await isAdminCaller(ctx, cfg))) {
          await ctx.answerCallbackQuery({ text: "دسترسی غیرمجاز", show_alert: true });
          return;
        }
        await ctx.answerCallbackQuery();
        await renderAdminPendingList(ctx, cfg);
        return;
      }

      if (data.startsWith("admin:approve:")) {
        if (!(await isAdminCaller(ctx, cfg))) {
          await ctx.answerCallbackQuery({ text: "دسترسی غیرمجاز", show_alert: true });
          return;
        }
        const orderId = data.slice("admin:approve:".length);
        const reviewer = ctx.from.username
          ? `tg:@${ctx.from.username}`
          : `tg:${ctx.from.id}`;
        try {
          const res = await approvePaymentOrder(orderId, reviewer);
          await ctx.answerCallbackQuery({
            text: `✅ سفارش ${res.orderCode} تأیید شد!`,
            show_alert: true,
          });
        } catch (err) {
          await ctx.answerCallbackQuery({
            text: err instanceof Error ? err.message : "خطا در تأیید",
            show_alert: true,
          });
        }
        return;
      }

      if (data.startsWith("admin:reject:")) {
        if (!(await isAdminCaller(ctx, cfg))) {
          await ctx.answerCallbackQuery({ text: "دسترسی غیرمجاز", show_alert: true });
          return;
        }
        const orderId = data.slice("admin:reject:".length);
        await ctx.answerCallbackQuery();
        const kb = new InlineKeyboard()
          .text("❌ مبلغ نادرست", `admin:rej:${orderId}:1`)
          .text("❌ فیش نامعتبر", `admin:rej:${orderId}:2`)
          .row()
          .text("❌ واریز یافت نشد", `admin:rej:${orderId}:3`)
          .text("❌ رد سریع", `admin:rej:${orderId}:4`);
        await ctx.reply("علت رد کردن این پرداخت را انتخاب کنید:", {
          reply_markup: kb,
        });
        return;
      }

      if (data.startsWith("admin:rej:")) {
        if (!(await isAdminCaller(ctx, cfg))) {
          await ctx.answerCallbackQuery({ text: "دسترسی غیرمجاز", show_alert: true });
          return;
        }
        const [, , orderId, code] = data.split(":");
        const reasons: Record<string, string> = {
          "1": "مبلغ واریزی با مبلغ فاکتور مطابقت ندارد.",
          "2": "تصویر یا اطلاعات فیش واریزی نامعتبر/ناخوانا است.",
          "3": "تراکنش در حساب بانکی مقصد یافت نشد.",
          "4": "فیش واریزی توسط ادمین رد شد.",
        };
        const reviewer = ctx.from.username
          ? `tg:@${ctx.from.username}`
          : `tg:${ctx.from.id}`;
        try {
          const res = await rejectPaymentOrder(
            orderId,
            reviewer,
            reasons[code] || reasons["4"],
          );
          await ctx.answerCallbackQuery({ text: `❌ سفارش ${res.orderCode} رد شد.` });
          await ctx.editMessageText(`❌ سفارش ${res.orderCode} رد شد.`);
        } catch (err) {
          await ctx.answerCallbackQuery({
            text: err instanceof Error ? err.message : "خطا در رد سفارش",
            show_alert: true,
          });
        }
        return;
      }

      await ctx.answerCallbackQuery();
    } catch (err) {
      console.error("[bot] callback error:", err);
      await ctx.answerCallbackQuery({ text: "خطای داخلی رخ داد" }).catch(() => {});
    }
  });

  bot.on("message", async (ctx) => {
    const cfg = await getOrCreateBotConfig();
    const tgUser = await upsertTelegramUser(ctx);

    if (tgUser.flowState?.startsWith("awaiting_receipt:")) {
      const orderId = tgUser.flowState.slice("awaiting_receipt:".length);
      await handleReceiptSubmission(ctx, cfg, tgUser, orderId);
      return;
    }

    if (tgUser.flowState === "awaiting_topup_amount") {
      const rawText = normalizeDigits((ctx.message?.text || "").trim());
      const amt = Number(rawText);
      if (
        !Number.isInteger(amt) ||
        amt < cfg.minTopupToman ||
        amt > 50_000_000
      ) {
        await ctx.reply(
          `⚠️ لطفاً یک عدد صحیح بین <b>${esc(formatToman(cfg.minTopupToman))}</b> تا <b>۵۰,۰۰۰,۰۰۰ تومان</b> وارد کنید:`,
          {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard().text("❌ انصراف", "wallet:show"),
          },
        );
        return;
      }
      await createAndShowTopupInvoice(ctx, cfg, tgUser, amt);
      return;
    }

    if (tgUser.flowState === "awaiting_ref_code") {
      const rawCode = (ctx.message?.text || "").trim();
      const res = await bindReferralCode(tgUser.id, rawCode);
      if (!res.ok) {
        await ctx.reply(`⚠️ ${esc(res.error || "کد معرف نامعتبر است")}`, {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard().text("❌ انصراف", "referral:show"),
        });
        return;
      }
      await prisma.telegramUser.update({
        where: { id: tgUser.id },
        data: { flowState: null },
      });
      await ctx.reply(
        `🎉 کد معرف <b>${esc(res.referrerDisplay || "")}</b> با موفقیت ثبت شد!`,
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard()
            .text("🎁 صفحه دعوت", "referral:show")
            .text("🏠 منوی اصلی", "menu:home"),
        },
      );
      return;
    }

    await renderHomeMenu(ctx, cfg);
  });

  return bot;
}

async function runSupervisor(): Promise<void> {
  let activeBot: Bot | null = null;
  let activeToken: string | null = null;
  let pollingTask: Promise<void> | null = null;

  const stopActive = async () => {
    if (activeBot) {
      console.log("[bot] Stopping active Telegram bot instance...");
      try {
        await activeBot.stop();
      } catch {
        // Ignore stop errors
      }
      activeBot = null;
      activeToken = null;
      pollingTask = null;
    }
  };

  process.on("SIGINT", async () => {
    await stopActive();
    process.exit(0);
  });
  process.on("SIGTERM", async () => {
    await stopActive();
    process.exit(0);
  });

  console.log("[bot] Windscribe Telegram Bot supervisor started");

  while (true) {
    try {
      const cfg = await getOrCreateBotConfig();
      const token = cfg.enabled ? getDecryptedBotToken(cfg) : null;

      if (!token) {
        if (activeBot) {
          await stopActive();
        }
      } else if (token !== activeToken) {
        await stopActive();
        console.log("[bot] Starting GrammY polling with configured bot token...");
        const bot = createBotInstance(token);
        activeBot = bot;
        activeToken = token;
        pollingTask = bot
          .start({
            onStart: (me) => {
              console.log(`[bot] Online as @${me.username} (id=${me.id})`);
              void bot.api
                .setMyCommands([
                  { command: "start", description: "منوی اصلی ربات" },
                  { command: "profile", description: "پروفایل و اعتبار باقی‌مانده" },
                  { command: "buy", description: "خرید یا تمدید اشتراک" },
                  { command: "wallet", description: "کیف پول و شارژ حساب" },
                  { command: "referral", description: "دعوت از دوستان و کسب درآمد" },
                  { command: "cancel", description: "لغو عملیات در حال انجام" },
                ])
                .catch((err) => {
                  console.warn("[bot] Failed setting commands:", err);
                });
            },
          })
          .catch((err) => {
            console.error("[bot] Polling stopped with error:", err);
            if (activeBot === bot) {
              activeBot = null;
              activeToken = null;
              pollingTask = null;
            }
          });
        void pollingTask;
      }
    } catch (err) {
      console.error("[bot] Supervisor tick error:", err);
    }

    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
}

void runSupervisor();
