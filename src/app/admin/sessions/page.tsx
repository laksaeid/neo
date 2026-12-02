"use client";

import { ActivityIcon, RefreshCwIcon, ZapOffIcon } from "lucide-react";
import React, { useState } from "react";
import { toast } from "sonner";
import { useLanguage } from "@/components/language-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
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
  useRevokeSessionMutation,
  useSessionsQuery,
} from "@/hooks/use-admin-queries";
import { formatDateTime } from "@/lib/format";

export default function SessionsPage() {
  const { locale, t } = useLanguage();
  const [includeRevoked, setIncludeRevoked] = useState(false);

  const sessionsQuery = useSessionsQuery(includeRevoked);
  const revokeMut = useRevokeSessionMutation();

  const handleKick = async (id: string) => {
    try {
      await revokeMut.mutateAsync(id);
      toast.success(
        locale === "fa" ? "سشن قطع و لغو شد" : "Session revoked and kicked",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed revoking session");
    }
  };

  const sessions = sessionsQuery.data?.sessions ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">
            {t.sessions.title}
          </h1>
          <p className="text-sm text-muted-foreground">{t.sessions.subtitle}</p>
        </div>

        <Button
          variant="outline"
          onClick={() => void sessionsQuery.refetch()}
          disabled={sessionsQuery.isFetching}
        >
          {sessionsQuery.isFetching ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <RefreshCwIcon data-icon="inline-start" />
          )}
          {t.common.refresh}
        </Button>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <CardTitle>{t.sessions.title}</CardTitle>
          <Field orientation="horizontal" className="w-auto">
            <Switch
              id="show-revoked"
              checked={includeRevoked}
              onCheckedChange={setIncludeRevoked}
            />
            <FieldLabel htmlFor="show-revoked">
              {t.sessions.showRevoked}
            </FieldLabel>
          </Field>
        </CardHeader>

        <CardContent>
          {sessionsQuery.isLoading ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : sessionsQuery.isError ? (
            <Alert variant="destructive">
              <AlertTitle>{t.common.error}</AlertTitle>
              <AlertDescription>
                {sessionsQuery.error instanceof Error
                  ? sessionsQuery.error.message
                  : "Failed loading sessions"}
              </AlertDescription>
            </Alert>
          ) : sessions.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ActivityIcon />
                </EmptyMedia>
                <EmptyTitle>{t.common.none}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.sessions.user}</TableHead>
                  <TableHead>{t.sessions.tunnelUser}</TableHead>
                  <TableHead>{t.sessions.lastIp}</TableHead>
                  <TableHead>{t.sessions.onlineIps}</TableHead>
                  <TableHead>{t.sessions.lastSeen}</TableHead>
                  <TableHead>{t.common.status}</TableHead>
                  <TableHead>{t.common.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sessions.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">{s.username}</TableCell>
                    <TableCell dir="ltr" className="font-mono text-xs">
                      {s.tunnelUsername}
                    </TableCell>
                    <TableCell dir="ltr" className="font-mono text-xs">
                      {s.lastIp || "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {s.onlineIps.length === 0 ? (
                          <span className="text-xs text-muted-foreground">
                            —
                          </span>
                        ) : (
                          s.onlineIps.map((ip) => (
                            <Badge
                              key={ip}
                              variant="secondary"
                              className="font-mono text-xs"
                            >
                              {ip}
                            </Badge>
                          ))
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(s.lastSeenAt, locale)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={s.revokedAt ? "secondary" : "default"}>
                        {s.revokedAt ? t.common.revoked : t.common.active}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {!s.revokedAt && (
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={revokeMut.isPending}
                          onClick={() => void handleKick(s.id)}
                        >
                          <ZapOffIcon data-icon="inline-start" />
                          {t.sessions.kick}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
