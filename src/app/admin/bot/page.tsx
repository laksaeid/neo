"use client";

import {
  BotIcon,
  CopyIcon,
  SaveIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { useLanguage } from "@/components/language-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  useBotConfigQuery,
  useDeleteReleaseMutation,
  useReleasesQuery,
  useUpdateBotConfigMutation,
  useUploadReleaseMutation,
} from "@/hooks/use-admin-queries";
import { formatToman, formatTomanEn, getPricingMatrix } from "@/lib/bot-pricing";
import { formatBytes, formatDateTime } from "@/lib/format";

export default function BotSettingsPage() {
  const { locale, t } = useLanguage();
  const botQuery = useBotConfigQuery();
  const updateMut = useUpdateBotConfigMutation();
  const releasesQuery = useReleasesQuery();
  const uploadReleaseMut = useUploadReleaseMutation();
  const deleteReleaseMut = useDeleteReleaseMutation();

  const [androidVersion, setAndroidVersion] = useState("0.1.0");
  const [androidFile, setAndroidFile] = useState<File | null>(null);
  const [windowsVersion, setWindowsVersion] = useState("0.1.0");
  const [windowsFile, setWindowsFile] = useState<File | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [botToken, setBotToken] = useState("");
  const [adminTelegramIds, setAdminTelegramIds] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [cardHolderName, setCardHolderName] = useState("");
  const [bankName, setBankName] = useState("");
  const [supportUsername, setSupportUsername] = useState("");
  const [channelUsername, setChannelUsername] = useState("");
  const [publicApiUrl, setPublicApiUrl] = useState("https://185.229.117.163:8443");
  const [androidDownloadUrl, setAndroidDownloadUrl] = useState("");
  const [windowsDownloadUrl, setWindowsDownloadUrl] = useState("");
  const [basePriceToman, setBasePriceToman] = useState("125000");
  const [defaultTrafficGb, setDefaultTrafficGb] = useState("-1");
  const [referralRewardToman, setReferralRewardToman] = useState("25000");
  const [minTopupToman, setMinTopupToman] = useState("50000");

  useEffect(() => {
    const cfg = botQuery.data?.config;
    if (!cfg) return;
    setEnabled(cfg.enabled);
    setAdminTelegramIds(cfg.adminTelegramIds);
    setCardNumber(cfg.cardNumber);
    setCardHolderName(cfg.cardHolderName);
    setBankName(cfg.bankName);
    setSupportUsername(cfg.supportUsername);
    setChannelUsername(cfg.channelUsername);
    setPublicApiUrl(cfg.publicApiUrl);
    setAndroidDownloadUrl(cfg.androidDownloadUrl);
    setWindowsDownloadUrl(cfg.windowsDownloadUrl);
    setBasePriceToman(String(cfg.basePriceToman));
    setDefaultTrafficGb(String(cfg.defaultTrafficGb));
    setReferralRewardToman(String(cfg.referralRewardToman));
    setMinTopupToman(String(cfg.minTopupToman));
  }, [botQuery.data?.config]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateMut.mutateAsync({
        enabled,
        ...(botToken.trim() ? { botToken: botToken.trim() } : {}),
        adminTelegramIds,
        cardNumber,
        cardHolderName,
        bankName,
        supportUsername,
        channelUsername,
        publicApiUrl,
        androidDownloadUrl,
        windowsDownloadUrl,
        basePriceToman: Number(basePriceToman) || 125000,
        defaultTrafficGb: Number(defaultTrafficGb),
        referralRewardToman: Math.max(0, Number(referralRewardToman) || 0),
        minTopupToman: Math.max(10000, Number(minTopupToman) || 50000),
      });
      setBotToken("");
      toast.success(
        locale === "fa"
          ? "تنظیمات ربات تلگرام ذخیره شد"
          : "Telegram Bot settings saved",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed saving bot config");
    }
  };

  const liveMatrix = getPricingMatrix(Number(basePriceToman) || 125000);
  const cfg = botQuery.data?.config;
  const manifest = releasesQuery.data?.manifest;

  const handleReleaseUpload = async (platform: "android" | "windows") => {
    const file = platform === "android" ? androidFile : windowsFile;
    const version = platform === "android" ? androidVersion : windowsVersion;
    if (!file) {
      toast.error(
        locale === "fa"
          ? "ابتدا فایل نصبی را انتخاب کنید"
          : "Please select a release file first",
      );
      return;
    }
    try {
      const res = await uploadReleaseMut.mutateAsync({ platform, version, file });
      if (platform === "android") {
        setAndroidFile(null);
        setAndroidDownloadUrl(res.downloadUrl);
      } else {
        setWindowsFile(null);
        setWindowsDownloadUrl(res.downloadUrl);
      }
      toast.success(
        locale === "fa"
          ? `نسخه ${platform === "android" ? "اندروید" : "ویندوز"} آپلود و لینک ربات بروزرسانی شد`
          : `Uploaded ${platform} release & updated bot download link`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    }
  };

  const handleReleaseDelete = async (platform: "android" | "windows") => {
    try {
      await deleteReleaseMut.mutateAsync(platform);
      if (platform === "android") setAndroidDownloadUrl("");
      else setWindowsDownloadUrl("");
      toast.success(
        locale === "fa" ? "فایل انتشار حذف شد" : "Release deleted",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <BotIcon className="size-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight">{t.nav.bot}</h1>
            {cfg && (
              <Badge variant={cfg.enabled && cfg.hasBotToken ? "default" : "secondary"}>
                {cfg.enabled && cfg.hasBotToken
                  ? t.common.active
                  : t.common.disabled}
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {locale === "fa"
              ? "پیکربندی توکن ربات @BotFather، شماره کارت بانکی، آیدی عددی ادمین‌ها و تعرفه‌های اشتراک"
              : "Configure BotFather token, bank card details, Telegram admin IDs, and subscription pricing"}
          </p>
        </div>
      </div>

      {botQuery.isLoading ? (
        <Card>
          <CardHeader>
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-4 w-72" />
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      ) : botQuery.isError ? (
        <Alert variant="destructive">
          <AlertTitle>{t.common.error}</AlertTitle>
          <AlertDescription>
            {botQuery.error instanceof Error
              ? botQuery.error.message
              : "Failed loading bot config"}
          </AlertDescription>
        </Alert>
      ) : (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="flex flex-col gap-6"
        >
          <Card>
            <CardHeader>
              <CardTitle>
                {locale === "fa" ? "اتصال ربات و ادمین‌ها" : "Bot Connection & Admins"}
              </CardTitle>
              <CardDescription>
                {locale === "fa"
                  ? "ربات هر ۱۰ ثانیه تغییرات این صفحه را به‌صورت خودکار دریافت و اعمال می‌کند."
                  : "The bot service hot-reloads changes saved here within ~10 seconds."}
              </CardDescription>
            </CardHeader>

            <CardContent>
              <FieldGroup>
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldLabel htmlFor="bot-enabled">
                      {locale === "fa" ? "فعال‌سازی ربات تلگرام" : "Enable Telegram Bot"}
                    </FieldLabel>
                    <FieldDescription>
                      {locale === "fa"
                        ? "برای شروع polling توسط سرویس neo-bot فعال کنید"
                        : "Turn on to start polling in neo-bot.service"}
                    </FieldDescription>
                  </FieldContent>
                  <Switch
                    id="bot-enabled"
                    checked={enabled}
                    onCheckedChange={setEnabled}
                  />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="bot-token">
                      {locale === "fa" ? "توکن ربات (BotFather)" : "Bot Token"}
                    </FieldLabel>
                    <Input
                      id="bot-token"
                      type="password"
                      dir="ltr"
                      placeholder={
                        cfg?.hasBotToken
                          ? `${cfg.maskedBotToken} (${locale === "fa" ? "خالی بگذارید تا حفظ شود" : "leave blank to keep"})`
                          : "123456789:AA..."
                      }
                      value={botToken}
                      onChange={(e) => setBotToken(e.target.value)}
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="bot-admins">
                      {locale === "fa"
                        ? "آیدی عددی ادمین‌های تلگرام (جداشده با کاما)"
                        : "Admin Telegram IDs (comma-separated)"}
                    </FieldLabel>
                    <Input
                      id="bot-admins"
                      dir="ltr"
                      placeholder="123456789, 987654321"
                      value={adminTelegramIds}
                      onChange={(e) => setAdminTelegramIds(e.target.value)}
                    />
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <Field>
                    <FieldLabel htmlFor="bot-card">
                      {locale === "fa" ? "شماره کارت ۱۶ رقمی" : "Card Number"}
                    </FieldLabel>
                    <Input
                      id="bot-card"
                      dir="ltr"
                      placeholder="6037-9918-0000-0000"
                      value={cardNumber}
                      onChange={(e) => setCardNumber(e.target.value)}
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="bot-holder">
                      {locale === "fa" ? "نام صاحب حساب" : "Card Holder Name"}
                    </FieldLabel>
                    <Input
                      id="bot-holder"
                      value={cardHolderName}
                      onChange={(e) => setCardHolderName(e.target.value)}
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="bot-bank">
                      {locale === "fa" ? "نام بانک" : "Bank Name"}
                    </FieldLabel>
                    <Input
                      id="bot-bank"
                      placeholder={locale === "fa" ? "مثلاً: بانک ملی" : "Bank Melli"}
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                    />
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="bot-base-price">
                      {locale === "fa"
                        ? "قیمت پایه (۱ ماه / ۱ کاربر — تومان)"
                        : "Base Price (1 Month / 1 Device — Toman)"}
                    </FieldLabel>
                    <Input
                      id="bot-base-price"
                      type="number"
                      min={1000}
                      dir="ltr"
                      value={basePriceToman}
                      onChange={(e) => setBasePriceToman(e.target.value)}
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="bot-traffic">
                      {locale === "fa"
                        ? "سقف حجم پیش‌فرض (گیگابایت، 1- = نامحدود)"
                        : "Default Traffic Quota (GB, -1 = Unlimited)"}
                    </FieldLabel>
                    <Input
                      id="bot-traffic"
                      type="number"
                      min={-1}
                      dir="ltr"
                      value={defaultTrafficGb}
                      onChange={(e) => setDefaultTrafficGb(e.target.value)}
                    />
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="bot-ref-reward">
                      {locale === "fa"
                        ? "پاداش دعوت به ازای هر خرید موفق (تومان)"
                        : "Referral Reward Per Purchase (Toman)"}
                    </FieldLabel>
                    <Input
                      id="bot-ref-reward"
                      type="number"
                      min={0}
                      dir="ltr"
                      value={referralRewardToman}
                      onChange={(e) => setReferralRewardToman(e.target.value)}
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="bot-min-topup">
                      {locale === "fa"
                        ? "حداقل مبلغ شارژ کیف پول (تومان)"
                        : "Minimum Wallet Top-up (Toman)"}
                    </FieldLabel>
                    <Input
                      id="bot-min-topup"
                      type="number"
                      min={10000}
                      dir="ltr"
                      value={minTopupToman}
                      onChange={(e) => setMinTopupToman(e.target.value)}
                    />
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <Field>
                    <FieldLabel htmlFor="bot-api">
                      {locale === "fa" ? "آدرس API برای کلاینت" : "Client API URL"}
                    </FieldLabel>
                    <Input
                      id="bot-api"
                      dir="ltr"
                      value={publicApiUrl}
                      onChange={(e) => setPublicApiUrl(e.target.value)}
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="bot-support">
                      {locale === "fa" ? "آیدی پشتیبانی تلگرام" : "Support Username"}
                    </FieldLabel>
                    <Input
                      id="bot-support"
                      dir="ltr"
                      placeholder="@support"
                      value={supportUsername}
                      onChange={(e) => setSupportUsername(e.target.value)}
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="bot-channel">
                      {locale === "fa" ? "آیدی کانال (اختیاری)" : "Channel Username"}
                    </FieldLabel>
                    <Input
                      id="bot-channel"
                      dir="ltr"
                      placeholder="@channel"
                      value={channelUsername}
                      onChange={(e) => setChannelUsername(e.target.value)}
                    />
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="bot-android">
                      {locale === "fa" ? "لینک دانلود اندروید (اختیاری)" : "Android Download URL"}
                    </FieldLabel>
                    <Input
                      id="bot-android"
                      dir="ltr"
                      value={androidDownloadUrl}
                      onChange={(e) => setAndroidDownloadUrl(e.target.value)}
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="bot-win">
                      {locale === "fa" ? "لینک دانلود ویندوز (اختیاری)" : "Windows Download URL"}
                    </FieldLabel>
                    <Input
                      id="bot-win"
                      dir="ltr"
                      value={windowsDownloadUrl}
                      onChange={(e) => setWindowsDownloadUrl(e.target.value)}
                    />
                  </Field>
                </div>
              </FieldGroup>
            </CardContent>

            <CardFooter>
              <Button type="submit" disabled={updateMut.isPending}>
                {updateMut.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <SaveIcon data-icon="inline-start" />
                )}
                {t.common.save}
              </Button>
            </CardFooter>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                {locale === "fa"
                  ? "جدول محاسبه‌شده تعرفه‌ها (۱۲ پلن)"
                  : "Live Pricing Matrix (12 Plans)"}
              </CardTitle>
              <CardDescription>
                {locale === "fa"
                  ? "تخفیف دوره‌ای (۱۰٪ / ۱۵٪ / ۲۰٪) + تخفیف چندکاربره (۲۰٪ / ۳۵٪)"
                  : "Multi-month discounts (10% / 15% / 20%) + multi-device discounts (20% / 35%)"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{locale === "fa" ? "دوره" : "Period"}</TableHead>
                    <TableHead>{locale === "fa" ? "۱ کاربره" : "1 Device"}</TableHead>
                    <TableHead>{locale === "fa" ? "۲ کاربره" : "2 Devices"}</TableHead>
                    <TableHead>{locale === "fa" ? "۴ کاربره" : "4 Devices"}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {liveMatrix.map((row) => (
                    <TableRow key={row.months}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          <span>
                            {row.months}{" "}
                            {locale === "fa" ? "ماهه" : row.months === 1 ? "Month" : "Months"}
                          </span>
                          {row.discountLabel && (
                            <Badge variant="secondary">{row.discountLabel}</Badge>
                          )}
                        </div>
                      </TableCell>
                      {row.prices.map((cell) => (
                        <TableCell key={cell.maxDevices} className="tabular-nums">
                          {locale === "fa"
                            ? formatToman(cell.amountToman)
                            : formatTomanEn(cell.amountToman)}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                {locale === "fa"
                  ? "انتشار و آپلود اپلیکیشن NeoVPN (اندروید و ویندوز)"
                  : "NeoVPN App Releases (Android & Windows)"}
              </CardTitle>
              <CardDescription>
                {locale === "fa"
                  ? "فایل APK اندروید یا نصاب ویندوز (EXE/MSI/ZIP) را مستقیماً روی سرور آپلود کنید تا لینک دانلود ربات به‌صورت خودکار ثبت شود."
                  : "Upload Android APK or Windows installer (EXE/MSI/ZIP) directly to the server; bot download URLs update automatically."}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-6 md:grid-cols-2">
              {(["android", "windows"] as const).map((platform) => {
                const entry = manifest?.[platform];
                const isAndroid = platform === "android";
                const versionVal = isAndroid ? androidVersion : windowsVersion;
                const setVersionVal = isAndroid ? setAndroidVersion : setWindowsVersion;
                const selectedFile = isAndroid ? androidFile : windowsFile;
                const setSelectedFile = isAndroid ? setAndroidFile : setWindowsFile;

                return (
                  <div
                    key={platform}
                    className="flex flex-col gap-4 rounded-lg border border-border bg-secondary/20 p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">
                        {isAndroid
                          ? locale === "fa"
                            ? "اپلیکیشن اندروید (.apk)"
                            : "Android APK (.apk)"
                          : locale === "fa"
                            ? "اپلیکیشن ویندوز (.exe / .msi / .zip)"
                            : "Windows Installer (.exe / .msi / .zip)"}
                      </span>
                      {entry && (
                        <Badge variant="secondary">v{entry.version}</Badge>
                      )}
                    </div>

                    {entry ? (
                      <div className="flex flex-col gap-2 rounded-md border border-border bg-background/50 p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <code dir="ltr" className="truncate font-semibold">
                            {entry.filename}
                          </code>
                          <span className="shrink-0 text-muted-foreground tabular-nums">
                            {formatBytes(entry.sizeBytes)}
                          </span>
                        </div>
                        <div className="text-muted-foreground">
                          {formatDateTime(entry.updatedAt, locale)}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              void navigator.clipboard.writeText(entry.downloadUrl);
                              toast.success(t.common.copied);
                            }}
                          >
                            <CopyIcon data-icon="inline-start" />
                            {t.common.copy}
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={deleteReleaseMut.isPending}
                            onClick={() => void handleReleaseDelete(platform)}
                          >
                            <Trash2Icon data-icon="inline-start" />
                            {t.common.delete}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-muted-foreground">
                        {locale === "fa"
                          ? "هنوز فایلی برای این پلتفرم آپلود نشده است."
                          : "No release uploaded yet for this platform."}
                      </div>
                    )}

                    <FieldGroup>
                      <Field>
                        <FieldLabel htmlFor={`rel-ver-${platform}`}>
                          {locale === "fa" ? "نسخه (Version)" : "Version"}
                        </FieldLabel>
                        <Input
                          id={`rel-ver-${platform}`}
                          dir="ltr"
                          placeholder="0.1.0"
                          value={versionVal}
                          onChange={(e) => setVersionVal(e.target.value)}
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor={`rel-file-${platform}`}>
                          {locale === "fa" ? "انتخاب فایل" : "Select File"}
                        </FieldLabel>
                        <Input
                          id={`rel-file-${platform}`}
                          type="file"
                          accept={isAndroid ? ".apk" : ".exe,.msi,.zip"}
                          onChange={(e) =>
                            setSelectedFile(e.target.files?.[0] ?? null)
                          }
                        />
                      </Field>
                    </FieldGroup>

                    <Button
                      type="button"
                      disabled={!selectedFile || uploadReleaseMut.isPending}
                      onClick={() => void handleReleaseUpload(platform)}
                    >
                      {uploadReleaseMut.isPending ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <UploadIcon data-icon="inline-start" />
                      )}
                      {locale === "fa"
                        ? isAndroid
                          ? "آپلود APK اندروید"
                          : "آپلود فایل ویندوز"
                        : `Upload ${platform}`}
                    </Button>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </form>
      )}
    </div>
  );
}
