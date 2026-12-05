"use client";

import { ArrowLeftIcon, BookOpenIcon, FileJsonIcon } from "lucide-react";
import Link from "next/link";
import React from "react";
import { useLanguage } from "@/components/language-provider";
import { SwaggerViewer } from "@/components/swagger-viewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export default function ApiDocsPage() {
  const { locale, setLocale } = useLanguage();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-4 lg:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow">
              <BookOpenIcon className="size-5" />
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight">
                  {locale === "fa"
                    ? "مستندات تعاملی API (Swagger)"
                    : "Interactive API Docs (Swagger)"}
                </h1>
                <Badge>OpenAPI 3.0.3</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {locale === "fa"
                  ? "راهنمای اتصال کلاینت‌ها، رله TLS و مدیریت پنل"
                  : "Client Control Plane, TLS Relay Edge, and Admin API reference"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              spacing={0}
              value={locale}
              onValueChange={(v) => {
                if (v === "fa" || v === "en") setLocale(v);
              }}
            >
              <ToggleGroupItem value="fa">FA</ToggleGroupItem>
              <ToggleGroupItem value="en">EN</ToggleGroupItem>
            </ToggleGroup>

            <Button variant="outline" size="sm" asChild>
              <a href="/api/openapi.json" target="_blank" rel="noreferrer">
                <FileJsonIcon data-icon="inline-start" />
                openapi.json
              </a>
            </Button>

            <Button size="sm" asChild>
              <Link href="/admin">
                <ArrowLeftIcon data-icon="inline-start" />
                {locale === "fa" ? "بازگشت به پنل" : "Back to Panel"}
              </Link>
            </Button>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>
              {locale === "fa"
                ? "مراحل اتصال کلاینت یا اپلیکیشن جدید به این سرور"
                : "How Applications Connect to This Backend"}
            </CardTitle>
            <CardDescription>
              {locale === "fa"
                ? "برای تست سریع یا اتصال windscribe-tauri، کافی است آدرس پایه همین سرور را در Custom API Domain تنظیم کنید."
                : "To connect windscribe-tauri or any MV3-compatible client, set this server's origin URL as the Custom API Domain."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col gap-1.5 text-sm text-muted-foreground">
              <li>
                <code dir="ltr" className="text-foreground">
                  1. POST /AuthToken/login
                </code>{" "}
                — {locale === "fa" ? "دریافت توکن موقت" : "Get temporary secure_token"}
              </li>
              <li>
                <code dir="ltr" className="text-foreground">
                  2. POST /Session
                </code>{" "}
                — {locale === "fa" ? "ایجاد سشن و دریافت session_auth_hash" : "Create session & get session_auth_hash"}
              </li>
              <li>
                <code dir="ltr" className="text-foreground">
                  3. GET /assets/serverlist/chrome/&#123;is_premium&#125;/&#123;loc_hash&#125;
                </code>{" "}
                — {locale === "fa" ? "دریافت لیست کشورها و نودها" : "Fetch locations & tunnel hostnames"}
              </li>
              <li>
                <code dir="ltr" className="text-foreground">
                  4. GET /ServerCredentials (Bearer session_auth_hash)
                </code>{" "}
                — {locale === "fa" ? "دریافت یوزر/پسورد Base64 برای تونل" : "Fetch Base64 proxy credentials"}
              </li>
              <li>
                <code dir="ltr" className="text-foreground">
                  5. TLS + HTTP CONNECT host:443 (Basic Auth)
                </code>{" "}
                — {locale === "fa" ? "اتصال تونل VPN/Proxy" : "Establish VPN/Proxy tunnel"}
              </li>
              <li>
                <code dir="ltr" className="text-foreground">
                  6. POST /Session/usage (Bearer session_auth_hash)
                </code>{" "}
                — {locale === "fa" ? "ارسال مصرف دوره\u200cای و دریافت روزهای باقی\u200cمانده اشتراک" : "Report periodic usage delta & refresh remaining subscription days"}
              </li>
            </ol>
          </CardContent>
        </Card>

        <SwaggerViewer specUrl="/api/openapi.json" />
      </div>
    </div>
  );
}
