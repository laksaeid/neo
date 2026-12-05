export function formatBytes(bytesInput: number | string | bigint | null | undefined): string {
  const n =
    typeof bytesInput === "bigint"
      ? Number(bytesInput)
      : typeof bytesInput === "string"
        ? Number(bytesInput)
        : (bytesInput ?? 0);

  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let val = n;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  const digits = idx === 0 ? 0 : val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(digits)} ${units[idx]}`;
}

export function formatDateTime(
  value: string | Date | null | undefined,
  locale: "fa" | "en" = "fa",
): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(d);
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

export function formatRemainingDurationFa(expiresAt: Date | null): string {
  if (!expiresAt) return "نامحدود";
  const diffMs = expiresAt.getTime() - Date.now();
  if (diffMs <= 0) return "منقضی‌شده";

  const fa = (n: number) => new Intl.NumberFormat("fa-IR").format(n);
  const days = Math.floor(diffMs / 86_400_000);
  const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);

  if (days === 0) {
    return hours === 0 ? "کمتر از ۱ ساعت" : `${fa(hours)} ساعت`;
  }
  if (hours === 0) {
    return `${fa(days)} روز`;
  }
  return `${fa(days)} روز و ${fa(hours)} ساعت`;
}
