"use client";

import {
  ActivityIcon,
  CopyIcon,
  GlobeIcon,
  HardDriveIcon,
  KeyRoundIcon,
  RefreshCwIcon,
  UsersIcon,
} from "lucide-react";
import Link from "next/link";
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
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  useDashboardQuery,
  useSyncMasterMutation,
} from "@/hooks/use-admin-queries";
import { formatBytes, formatDateTime } from "@/lib/format";

export default function AdminDashboardPage() {
  const { locale, t } = useLanguage();
  const dashboardQuery = useDashboardQuery();
  const syncMut = useSyncMasterMutation();
  const [originUrl, setOriginUrl] = useState("https://api.yourdomain.com");

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOriginUrl(window.location.origin);
    }
  }, []);

  const data = dashboardQuery.data;

  const handleQuickSync = async () => {
    if (!data?.masters.length) {
      toast.info(t.dashboard.noMasterYet);
      return;
    }
    try {
      for (const m of data.masters) {
        if (m.status !== 0) {
          await syncMut.mutateAsync(m.id);
        }
      }
      toast.success(locale === "fa" ? "همگام‌سازی انجام شد" : "Sync completed");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sync failed");
    }
  };

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(originUrl);
      toast.success(t.common.copied);
    } catch {
      toast.error("Copy failed");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">
            {t.dashboard.title}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t.dashboard.subtitle}
          </p>
        </div>

        <Button
          onClick={() => void handleQuickSync()}
          disabled={syncMut.isPending || dashboardQuery.isLoading}
        >
          {syncMut.isPending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <RefreshCwIcon data-icon="inline-start" />
          )}
          {t.dashboard.syncNow}
        </Button>
      </div>

      {dashboardQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-8 w-20" />
              </CardHeader>
            </Card>
          ))}
        </div>
      ) : dashboardQuery.isError ? (
        <Alert variant="destructive">
          <AlertTitle>{t.common.error}</AlertTitle>
          <AlertDescription>
            {dashboardQuery.error instanceof Error
              ? dashboardQuery.error.message
              : "Failed loading dashboard"}
          </AlertDescription>
        </Alert>
      ) : data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription>{t.dashboard.activeUsers}</CardDescription>
                <UsersIcon className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold tabular-nums">
                  {data.stats.activeUsers} / {data.stats.totalUsers}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription>{t.dashboard.activeSessions}</CardDescription>
                <ActivityIcon className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold tabular-nums">
                  {data.stats.activeSessions}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription>{t.dashboard.totalTraffic}</CardDescription>
                <HardDriveIcon className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold tabular-nums">
                  {formatBytes(data.stats.totalTrafficBytes)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription>{t.dashboard.enabledNodes}</CardDescription>
                <GlobeIcon className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold tabular-nums">
                  {data.stats.enabledNodes} / {data.stats.totalNodes}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{t.dashboard.clientGuideTitle}</CardTitle>
              <CardDescription>{t.dashboard.clientGuideDesc}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary/40 px-4 py-3">
                <code dir="ltr" className="text-sm font-medium text-foreground">
                  {originUrl}
                </code>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopyOrigin()}
                >
                  <CopyIcon data-icon="inline-start" />
                  {t.common.copy}
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{t.dashboard.masterHealth}</CardTitle>
              </CardHeader>
              <CardContent>
                {data.masters.length === 0 ? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <KeyRoundIcon />
                      </EmptyMedia>
                      <EmptyTitle>{t.dashboard.noMasterYet}</EmptyTitle>
                    </EmptyHeader>
                    <EmptyContent>
                      <Button asChild size="sm">
                        <Link href="/admin/master">{t.dashboard.goToMaster}</Link>
                      </Button>
                    </EmptyContent>
                  </Empty>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t.master.label}</TableHead>
                        <TableHead>{t.common.status}</TableHead>
                        <TableHead>{t.master.nodesCount}</TableHead>
                        <TableHead>{t.master.lastSynced}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.masters.map((m) => (
                        <TableRow key={m.id}>
                          <TableCell className="font-medium">
                            <div className="flex flex-col">
                              <span>{m.label}</span>
                              <span className="text-xs text-muted-foreground">
                                {m.username}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                m.status === 1
                                  ? "default"
                                  : m.status === 2
                                    ? "destructive"
                                    : "secondary"
                              }
                            >
                              {m.status === 1
                                ? t.common.active
                                : m.status === 2
                                  ? t.common.error
                                  : t.common.disabled}
                            </Badge>
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {m.nodesCount}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {formatDateTime(m.lastSyncedAt, locale)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{t.dashboard.recentSessions}</CardTitle>
              </CardHeader>
              <CardContent>
                {data.recentSessions.length === 0 ? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <ActivityIcon />
                      </EmptyMedia>
                      <EmptyTitle>{t.common.none}</EmptyTitle>
                      <EmptyDescription>
                        {locale === "fa"
                          ? "هنوز هیچ سشن فعالی ثبت نشده است."
                          : "No active client sessions yet."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t.sessions.user}</TableHead>
                        <TableHead>{t.sessions.lastIp}</TableHead>
                        <TableHead>{t.sessions.lastSeen}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.recentSessions.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell className="font-medium">
                            {s.username}
                          </TableCell>
                          <TableCell dir="ltr" className="font-mono text-xs">
                            {s.lastIp || "—"}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {formatDateTime(s.lastSeenAt, locale)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
