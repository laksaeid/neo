"use client";

import { SaveIcon } from "lucide-react";
import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { useLanguage } from "@/components/language-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  useSettingsQuery,
  useUpdateSettingsMutation,
} from "@/hooks/use-admin-queries";

export default function SettingsPage() {
  const { locale, t } = useLanguage();
  const settingsQuery = useSettingsQuery();
  const updateMut = useUpdateSettingsMutation();

  const [dataPlaneMode, setDataPlaneMode] = useState<"relay" | "direct">(
    "relay",
  );
  const [relayBaseDomain, setRelayBaseDomain] = useState("nodes.yourdomain.com");
  const [relayPort, setRelayPort] = useState("443");
  const [maxDevicesPolicy, setMaxDevicesPolicy] = useState<
    "strict" | "evict_oldest"
  >("strict");
  const [autoSyncMinutes, setAutoSyncMinutes] = useState("10");

  useEffect(() => {
    const cfg = settingsQuery.data?.config;
    if (!cfg) return;
    setDataPlaneMode(cfg.dataPlaneMode);
    setRelayBaseDomain(cfg.relayBaseDomain);
    setRelayPort(String(cfg.relayPort));
    setMaxDevicesPolicy(cfg.maxDevicesPolicy);
    setAutoSyncMinutes(String(cfg.autoSyncMinutes));
  }, [settingsQuery.data?.config]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateMut.mutateAsync({
        dataPlaneMode,
        relayBaseDomain,
        relayPort: Number(relayPort) || 443,
        maxDevicesPolicy,
        autoSyncMinutes: Number(autoSyncMinutes) || 10,
      });
      toast.success(
        locale === "fa" ? "تنظیمات ذخیره شد" : "Settings saved",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">
          {t.settings.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t.settings.subtitle}</p>
      </div>

      {settingsQuery.isLoading ? (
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
      ) : settingsQuery.isError ? (
        <Alert variant="destructive">
          <AlertTitle>{t.common.error}</AlertTitle>
          <AlertDescription>
            {settingsQuery.error instanceof Error
              ? settingsQuery.error.message
              : "Failed loading settings"}
          </AlertDescription>
        </Alert>
      ) : (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex flex-col gap-6"
        >
          <Card>
            <CardHeader>
              <CardTitle>{t.settings.dataPlaneLabel}</CardTitle>
              <CardDescription>{t.settings.subtitle}</CardDescription>
            </CardHeader>

            <CardContent>
              <FieldGroup>
                <Field>
                  <FieldLabel>{t.settings.dataPlaneLabel}</FieldLabel>
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    value={dataPlaneMode}
                    onValueChange={(v) => {
                      if (v === "relay" || v === "direct") {
                        setDataPlaneMode(v);
                      }
                    }}
                  >
                    <ToggleGroupItem value="relay">
                      {t.common.relayMode}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="direct">
                      {t.common.directMode}
                    </ToggleGroupItem>
                  </ToggleGroup>
                  <FieldDescription>
                    {dataPlaneMode === "relay"
                      ? t.settings.relayOption
                      : t.settings.directOption}
                  </FieldDescription>
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="s-domain">
                      {t.settings.relayBaseDomain}
                    </FieldLabel>
                    <Input
                      id="s-domain"
                      dir="ltr"
                      value={relayBaseDomain}
                      onChange={(e) => setRelayBaseDomain(e.target.value)}
                      required
                    />
                    <FieldDescription>
                      {t.settings.relayBaseDomainHint.replace(
                        "{domain}",
                        relayBaseDomain,
                      )}
                    </FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="s-port">
                      {t.settings.relayPort}
                    </FieldLabel>
                    <Input
                      id="s-port"
                      type="number"
                      min={1}
                      max={65535}
                      value={relayPort}
                      onChange={(e) => setRelayPort(e.target.value)}
                      required
                    />
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel>{t.settings.maxDevicesPolicy}</FieldLabel>
                    <Select
                      value={maxDevicesPolicy}
                      onValueChange={(v) => {
                        if (v === "strict" || v === "evict_oldest") {
                          setMaxDevicesPolicy(v);
                        }
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="strict">
                            {t.settings.policyStrict}
                          </SelectItem>
                          <SelectItem value="evict_oldest">
                            {t.settings.policyEvict}
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="s-sync">
                      {t.settings.autoSyncMinutes}
                    </FieldLabel>
                    <Input
                      id="s-sync"
                      type="number"
                      min={1}
                      max={1440}
                      value={autoSyncMinutes}
                      onChange={(e) => setAutoSyncMinutes(e.target.value)}
                      required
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
              <CardTitle>{t.settings.deployGuide}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <pre
                dir="ltr"
                className="overflow-x-auto rounded-lg border border-border bg-secondary/40 p-4 text-xs leading-relaxed"
              >
{`# 1. Wildcard DNS A record
*.${relayBaseDomain}  ->  <RELAY_VPS_PUBLIC_IP>

# 2. Issue Wildcard TLS certificate (Let's Encrypt DNS-01)
certbot certonly --manual --preferred-challenges dns -d "*.${relayBaseDomain}"

# 3. Start panel + postgres + redis + Rust TLS relay
docker compose up -d --build`}
              </pre>
            </CardContent>
          </Card>
        </form>
      )}
    </div>
  );
}
