export const SUBSCRIPTION_PERIODS = [1, 3, 6, 12] as const;
export const DEVICE_TIERS = [1, 2, 4] as const;

export type SubscriptionPeriod = (typeof SUBSCRIPTION_PERIODS)[number];
export type DeviceTier = (typeof DEVICE_TIERS)[number];

const PERIOD_MULTIPLIER: Record<SubscriptionPeriod, number> = {
  1: 1.0,
  3: 2.7, // ~10% discount
  6: 5.1, // ~15% discount
  12: 9.6, // ~20% discount
};

const DEVICE_MULTIPLIER: Record<DeviceTier, number> = {
  1: 1.0,
  2: 1.6, // 20% off per device
  4: 2.6, // 35% off per device
};

export const PERIOD_DISCOUNT_LABEL: Record<SubscriptionPeriod, string> = {
  1: "",
  3: "۱۰٪ تخفیف",
  6: "۱۵٪ تخفیف",
  12: "۲۰٪ تخفیف",
};

export function isValidPeriod(m: number): m is SubscriptionPeriod {
  return m === 1 || m === 3 || m === 6 || m === 12;
}

export function isValidDeviceTier(d: number): d is DeviceTier {
  return d === 1 || d === 2 || d === 4;
}

export function calculatePlanPrice(
  basePriceToman: number,
  months: SubscriptionPeriod,
  maxDevices: DeviceTier,
): number {
  const safeBase = Math.max(1000, Math.floor(basePriceToman || 125000));
  const raw = safeBase * PERIOD_MULTIPLIER[months] * DEVICE_MULTIPLIER[maxDevices];
  return Math.round(raw / 5000) * 5000;
}

export interface PricingMatrixRow {
  months: SubscriptionPeriod;
  discountLabel: string;
  prices: Array<{ maxDevices: DeviceTier; amountToman: number }>;
}

export function getPricingMatrix(basePriceToman: number): PricingMatrixRow[] {
  return SUBSCRIPTION_PERIODS.map((months) => ({
    months,
    discountLabel: PERIOD_DISCOUNT_LABEL[months],
    prices: DEVICE_TIERS.map((maxDevices) => ({
      maxDevices,
      amountToman: calculatePlanPrice(basePriceToman, months, maxDevices),
    })),
  }));
}

export function formatToman(amount: number): string {
  return `${new Intl.NumberFormat("fa-IR").format(Math.max(0, Math.round(amount)))} تومان`;
}

export function formatTomanEn(amount: number): string {
  return `${new Intl.NumberFormat("en-US").format(Math.max(0, Math.round(amount)))} Toman`;
}

export function formatCardNumber(card: string): string {
  const digits = card.replace(/\D+/g, "");
  if (digits.length === 16) {
    return digits.replace(/(\d{4})(?=\d)/g, "$1-");
  }
  return card.trim();
}

export function parseAdminTelegramIds(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,;\n]+/)
        .map((s) => s.trim())
        .filter((s) => /^-?\d+$/.test(s)),
    ),
  );
}

export function renderProgressBar(used: number, max: number): string {
  if (max <= 0) return "🟩 نامحدود";
  const ratio = Math.min(1, Math.max(0, used / max));
  const filled = Math.round(ratio * 10);
  const empty = 10 - filled;
  const pct = Math.round(ratio * 100);
  return `${"█".repeat(filled)}${"░".repeat(empty)} ${pct}٪`;
}
