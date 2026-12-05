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
} from "../lib/bot-pricing";
import { decryptSecret, randomHex } from "../lib/crypto";
import { formatBytes, formatDateTime } from "../lib/format";
import {
  approvePaymentOrder,
  getDecryptedBotToken,
  getEffectiveAdminIds,
  getOrCreateBotConfig,
  rejectPaymentOrder,
  type AdminMessageRef,
} from "../lib/payment-service";
import { prisma } from "../lib/prisma";
import { computeRemainingSubscription } from "../lib/sub-user-service";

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
  return prisma.telegramUser.upsert({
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
      // Fallback to sending a new message if edit fails (e.g. photo caption or identical text)
    }
  }
  await ctx.reply(text, {
    parse_mode: "HTML",
    reply_markup,
  });
}

async function renderHomeMenu(ctx: Context, cfg: BotConfig): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);
  if (tgUser.flowState) {
    await prisma.telegramUser.update({
      where: { id: tgUser.id },
      data: { flowState: null },
    });
  }

  let subSummary = "⚪️ هنوز اشتراک فعالی ندارید.";
  if (tgUser.user) {
    const sub = computeRemainingSubscription(tgUser.user.expiresAt);
    if (tgUser.user.status !== 1) {
      subSummary = "⛔️ اشتراک شما غیرفعال است.";
    } else if (sub.remainingDays === 0) {
      subSummary = "🔴 اشتراک شما منقضی شده است.";
    } else if (sub.remainingDays !== null) {
      subSummary = `🟢 اشتراک فعال: <b>${sub.remainingDays} روز باقی‌مانده</b> (${tgUser.user.maxDevices} دستگاه)`;
    } else {
      subSummary = `🟢 اشتراک فعال: <b>نامحدود</b> (${tgUser.user.maxDevices} دستگاه)`;
    }
  }

  const name = esc(ctx.from?.first_name || "دوست عزیز");
  const text = [
    `🛡 <b>به ربات رسمی سرویس Windscribe VPN خوش آمدید، ${name}!</b>`,
    "",
    subSummary,
    "",
    `از منوی زیر گزینه مورد نظر خود را انتخاب کنید:`,
  ].join("\n");

  const kb = new InlineKeyboard()
    .text(
      tgUser.user ? "🛒 تمدید / ارتقای اشتراک" : "🛒 خرید اشتراک جدید",
      "buy:start",
    )
    .row()
    .text("👤 پروفایل و وضعیت اشتراک", "profile:show")
    .row()
    .text("📱 دانلود و راهنما", "guide:show")
    .text("🧾 سوابق پرداخت", "orders:list")
    .row()
    .text("💬 پشتیبانی", "support:show");

  if (await isAdminCaller(ctx, cfg)) {
    kb.row().text("🛠 پنل مدیریت", "admin:home");
  }

  await sendOrEdit(ctx, text, kb);
}

async function renderProfile(ctx: Context, cfg: BotConfig): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);
  const user = tgUser.user;

  if (!user) {
    const kb = new InlineKeyboard()
      .text("🛒 خرید اشتراک", "buy:start")
      .row()
      .text("🏠 منوی اصلی", "menu:home");

    await sendOrEdit(
      ctx,
      [
        `👤 <b>پروفایل کاربری</b>`,
        "",
        `شما هنوز اشتراک فعالی ثبت نکرده‌اید.`,
        `برای دریافت اکانت اختصاصی خود روی دکمه خرید کلیک کنید:`,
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

  const remainingLine =
    sub.remainingDays === null
      ? "نامحدود"
      : sub.remainingDays === 0
        ? "۰ روز (منقضی‌شده)"
        : `${sub.remainingDays} روز باقی‌مانده (${formatDateTime(user.expiresAt, "fa")})`;

  const usedNum = Number(user.trafficUsed);
  const maxNum = user.trafficMax < BigInt(0) ? -1 : Number(user.trafficMax);
  const trafficLine =
    maxNum < 0
      ? `${formatBytes(usedNum)} / نامحدود`
      : `${formatBytes(usedNum)} / ${formatBytes(maxNum)} (${renderProgressBar(usedNum, maxNum)})`;

  let plainPass = "—";
  if (tgUser.vpnPasswordEnc) {
    try {
      plainPass = decryptSecret(tgUser.vpnPasswordEnc);
    } catch {
      plainPass = "—";
    }
  }

  const lines = [
    `👤 <b>پروفایل اشتراک شما</b>`,
    "",
    `📌 وضعیت: <b>${statusLine}</b>`,
    `⏳ اعتبار باقی‌مانده: <b>${esc(remainingLine)}</b>`,
    `📊 مصرف ترافیک: <b>${esc(trafficLine)}</b>`,
    `📱 دستگاه‌های فعال: <b>${activeSessions} / ${user.maxDevices}</b>`,
    "",
    `🔑 <b>مشخصات اتصال در اپلیکیشن (کلیک برای کپی):</b>`,
    `👤 نام کاربری: <code>${esc(user.username)}</code>`,
    `🔒 رمز عبور: <code>${esc(plainPass)}</code>`,
    ...(user.accountHash
      ? [`🆔 کد ورود تک‌فیلدی (Hash): <code>${esc(user.accountHash)}</code>`]
      : []),
    `🌐 آدرس سرور API: <code>${esc(cfg.publicApiUrl)}</code>`,
  ];

  const kb = new InlineKeyboard()
    .text("🔄 بروزرسانی", "profile:show")
    .text("🛒 تمدید / ارتقا", "buy:start")
    .row()
    .text("📱 راهنمای اتصال", "guide:show")
    .text("🏠 منوی اصلی", "menu:home");

  await sendOrEdit(ctx, lines.join("\n"), kb);
}

async function renderPeriodSelector(ctx: Context, cfg: BotConfig): Promise<void> {
  const kb = new InlineKeyboard();
  for (const months of SUBSCRIPTION_PERIODS) {
    const discount = PERIOD_DISCOUNT_LABEL[months];
    const fromPrice = formatToman(calculatePlanPrice(cfg.basePriceToman, months, 1));
    const label = discount
      ? `📅 ${months} ماهه (${discount}) — از ${fromPrice}`
      : `📅 ${months} ماهه — از ${fromPrice}`;
    kb.text(label, `buy:period:${months}`).row();
  }
  kb.text("🔙 منوی اصلی", "menu:home");

  await sendOrEdit(
    ctx,
    [
      `🛒 <b>انتخاب مدت زمان اشتراک</b>`,
      "",
      `لطفاً دوره مورد نظر خود را انتخاب کنید:`,
    ].join("\n"),
    kb,
  );
}

async function renderDeviceSelector(
  ctx: Context,
  cfg: BotConfig,
  months: 1 | 3 | 6 | 12,
): Promise<void> {
  const kb = new InlineKeyboard();
  for (const devices of DEVICE_TIERS) {
    const price = calculatePlanPrice(cfg.basePriceToman, months, devices);
    const label = `👥 ${devices} کاربره (دستگاه هم‌زمان) — ${formatToman(price)}`;
    kb.text(label, `buy:plan:${months}:${devices}`).row();
  }
  kb.text("🔙 انتخاب دوره", "buy:start").text("🏠 منوی اصلی", "menu:home");

  await sendOrEdit(
    ctx,
    [
      `📱 <b>انتخاب تعداد کاربر / دستگاه هم‌زمان</b>`,
      "",
      `مدت انتخاب‌شده: <b>${months} ماهه</b>`,
      `حجم ترافیک: <b>${cfg.defaultTrafficGb < 0 ? "نامحدود" : `${cfg.defaultTrafficGb} GB`}</b>`,
      "",
      `تعداد دستگاه مجاز را انتخاب کنید:`,
    ].join("\n"),
    kb,
  );
}

async function createAndShowInvoice(
  ctx: Context,
  cfg: BotConfig,
  months: 1 | 3 | 6 | 12,
  maxDevices: 1 | 2 | 4,
): Promise<void> {
  const tgUser = await upsertTelegramUser(ctx);

  if (!cfg.cardNumber.trim()) {
    await sendOrEdit(
      ctx,
      "⚠️ شماره کارت بانکی هنوز در پنل ادمین ثبت نشده است. لطفاً با پشتیبانی تماس بگیرید.",
      new InlineKeyboard().text("💬 پشتیبانی", "support:show").text("🏠 منوی اصلی", "menu:home"),
    );
    return;
  }

  const amountToman = calculatePlanPrice(cfg.basePriceToman, months, maxDevices);
  const orderCode = `WS-${randomHex(3).toUpperCase()}`;

  const order = await prisma.paymentOrder.create({
    data: {
      orderCode,
      telegramUserId: tgUser.id,
      userId: tgUser.userId,
      months,
      maxDevices,
      trafficGb: cfg.defaultTrafficGb,
      amountToman,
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
    cfg.defaultTrafficGb < 0 ? "نامحدود" : `${cfg.defaultTrafficGb} گیگابایت`;

  const lines = [
    `🧾 <b>پیش‌فاکتور سفارش ${esc(order.orderCode)}</b>`,
    "",
    `📦 پلن: <b>${months} ماهه</b> | <b>${maxDevices} دستگاه هم‌زمان</b>`,
    `📊 حجم: <b>${quotaText}</b>`,
    `💰 مبلغ قابل پرداخت: <b>${esc(formatToman(amountToman))}</b>`,
    "",
    `💳 <b>اطلاعات واریز کارت به کارت:</b>`,
    `🏦 بانک: <b>${esc(cfg.bankName || "—")}</b>`,
    `👤 به نام: <b>${esc(cfg.cardHolderName || "—")}</b>`,
    `🔢 شماره کارت (لمس برای کپی):`,
    `<code>${esc(formattedCard)}</code>`,
    "",
    `📤 <b>پس از واریز، تصویر فیش (اسکرین‌شات) یا کد پیگیری را همینجا ارسال کنید.</b>`,
  ];

  const kb = new InlineKeyboard()
    .text("❌ لغو سفارش", `buy:cancel:${order.id}`)
    .text("🔙 تغییر پلن", `buy:period:${months}`);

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
    await ctx.reply("⚠️ لطفاً تصویر فیش واریزی یا متن کد پیگیری را ارسال کنید.");
    return;
  }

  const order = await prisma.paymentOrder.findUnique({
    where: { id: orderId },
  });
  if (!order || order.telegramUserId !== tgUser.id || order.status !== "pending_receipt") {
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

  await ctx.reply(
    [
      `✅ <b>فیش شما دریافت شد!</b>`,
      "",
      `🧾 کد سفارش: <code>${esc(updatedOrder.orderCode)}</code>`,
      `⏳ وضعیت: <b>در انتظار تأیید ادمین</b>`,
      `به‌محض بررسی و تأیید، اکانت شما به‌صورت خودکار فعال و مشخصات آن برایتان ارسال می‌شود.`,
    ].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("🏠 منوی اصلی", "menu:home"),
    },
  );

  // Forward to all configured Telegram admins
  const admins = getEffectiveAdminIds(cfg);
  const tgDisplay = getTgDisplay(tgUser);
  const adminCaption = [
    `🔔 <b>درخواست تأیید پرداخت کارت به کارت</b>`,
    "",
    `🧾 کد سفارش: <code>${esc(updatedOrder.orderCode)}</code>`,
    `👤 کاربر: ${esc(tgDisplay)}`,
    `📦 پلن: <b>${updatedOrder.months} ماهه</b> | <b>${updatedOrder.maxDevices} دستگاه</b> (${updatedOrder.isRenewal ? "تمدید" : "جدید"})`,
    `💰 مبلغ: <b>${esc(formatToman(updatedOrder.amountToman))}</b>`,
    ...(captionOrText ? [`📝 توضیح/پیگیری: <code>${esc(captionOrText)}</code>`] : []),
  ].join("\n");

  const adminKb = new InlineKeyboard()
    .text("✅ تأیید و فعال‌سازی", `admin:approve:${updatedOrder.id}`)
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
    pending_review: "🔎 در حال بررسی ادمین",
    approved: "✅ تأیید شده",
    rejected: "❌ رد شده",
    cancelled: "🚫 لغوشده",
  };

  const lines = [`🧾 <b>سوابق سفارش‌ها و پرداخت‌های شما</b>`, ""];
  if (orders.length === 0) {
    lines.push("هنوز سفارشی ثبت نکرده‌اید.");
  } else {
    for (const o of orders) {
      lines.push(
        `• <code>${esc(o.orderCode)}</code> — ${o.months}م / ${o.maxDevices}د — <b>${esc(formatToman(o.amountToman))}</b> — ${statusMap[o.status] || o.status}`,
      );
      if (o.status === "rejected" && o.rejectReason) {
        lines.push(`   ↳ علت: ${esc(o.rejectReason)}`);
      }
    }
  }

  await sendOrEdit(
    ctx,
    lines.join("\n"),
    new InlineKeyboard()
      .text("🛒 خرید اشتراک", "buy:start")
      .text("🏠 منوی اصلی", "menu:home"),
  );
}

async function renderGuide(ctx: Context, cfg: BotConfig): Promise<void> {
  const lines = [
    `📱 <b>راهنمای دانلود و اتصال اپلیکیشن Windscribe Client</b>`,
    "",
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
    `۲️⃣ در اپلیکیشن وارد تب <b>Account</b> (یا <b>Settings</b>) شوید.`,
    `۳️⃣ در فیلد <b>دامنه یا Relay سفارشی API</b> آدرس زیر را وارد کنید:`,
    `<code>${esc(cfg.publicApiUrl)}</code>`,
    "",
    `۴️⃣ با <b>نام کاربری و رمز عبور</b> (یا کد ورود تک‌فیلدی <b>Account Hash</b>) که در بخش «👤 پروفایل» می‌بینید وارد شوید و دکمه اتصال را بزنید!`,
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
    "",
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
    "",
    `در صورت بروز مشکل در واریز، تأیید فیش یا اتصال، کد سفارش یا نام کاربری خود را برای پشتیبانی ارسال کنید.`,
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

  const [tgCount, activeUsers, pendingOrders, approvedAgg] = await Promise.all([
    prisma.telegramUser.count(),
    prisma.user.count({ where: { status: 1 } }),
    prisma.paymentOrder.count({ where: { status: "pending_review" } }),
    prisma.paymentOrder.aggregate({
      where: { status: "approved" },
      _sum: { amountToman: true },
      _count: { id: true },
    }),
  ]);

  const lines = [
    `🛠 <b>پنل مدیریت ربات</b>`,
    "",
    `👥 کاربران تلگرام: <b>${tgCount}</b>`,
    `🟢 اکانت‌های VPN فعال: <b>${activeUsers}</b>`,
    `🔎 فیش‌های در انتظار تأیید: <b>${pendingOrders}</b>`,
    `✅ سفارش‌های تأییدشده: <b>${approvedAgg._count.id}</b>`,
    `💰 مجموع فروش: <b>${esc(formatToman(approvedAgg._sum.amountToman ?? 0))}</b>`,
  ];

  const kb = new InlineKeyboard()
    .text(`🔎 بررسی فیش‌های در انتظار (${pendingOrders})`, "admin:pending")
    .row()
    .text("🔄 بروزرسانی آمار", "admin:home")
    .text("🏠 منوی اصلی", "menu:home");

  await sendOrEdit(ctx, lines.join("\n"), kb);
}

async function renderAdminPendingList(ctx: Context, cfg: BotConfig): Promise<void> {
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
      new InlineKeyboard().text("🔙 پنل ادمین", "admin:home"),
    );
    return;
  }

  for (const o of orders) {
    const caption = [
      `🔎 <b>سفارش در انتظار تأیید</b>`,
      `🧾 کد: <code>${esc(o.orderCode)}</code>`,
      `👤 کاربر: ${esc(getTgDisplay(o.telegramUser))}`,
      `📦 پلن: <b>${o.months} ماهه</b> | <b>${o.maxDevices} دستگاه</b>`,
      `💰 مبلغ: <b>${esc(formatToman(o.amountToman))}</b>`,
      ...(o.receiptText ? [`📝 پیگیری: <code>${esc(o.receiptText)}</code>`] : []),
    ].join("\n");

    const kb = new InlineKeyboard()
      .text("✅ تأیید و فعال‌سازی", `admin:approve:${o.id}`)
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
    await renderHomeMenu(ctx, cfg);
  });

  bot.command("admin", async (ctx) => {
    const cfg = await getOrCreateBotConfig();
    await renderAdminHome(ctx, cfg);
  });

  bot.command("profile", async (ctx) => {
    const cfg = await getOrCreateBotConfig();
    await renderProfile(ctx, cfg);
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
        await createAndShowInvoice(ctx, cfg, m, d);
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
        await renderHomeMenu(ctx, cfg);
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
        const reviewer = ctx.from.username ? `tg:@${ctx.from.username}` : `tg:${ctx.from.id}`;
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
        const reviewer = ctx.from.username ? `tg:@${ctx.from.username}` : `tg:${ctx.from.id}`;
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
