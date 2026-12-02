"use client";

import { GlobeIcon, SearchIcon } from "lucide-react";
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
  useNodesQuery,
  useToggleNodeMutation,
} from "@/hooks/use-admin-queries";

export default function NodesPage() {
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const [country, setCountry] = useState("ALL");

  const nodesQuery = useNodesQuery(search, country);
  const toggleMut = useToggleNodeMutation();

  const nodes = nodesQuery.data?.nodes ?? [];
  const countries = nodesQuery.data?.countries ?? [];

  const handleToggleCountry = async (enabled: boolean) => {
    if (country === "ALL") return;
    try {
      await toggleMut.mutateAsync({
        scope: "country",
        countryCode: country,
        enabled,
      });
      toast.success(enabled ? t.common.active : t.common.disabled);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Toggle failed");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">{t.nodes.title}</h1>
        <p className="text-sm text-muted-foreground">{t.nodes.subtitle}</p>
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle>{t.nodes.title}</CardTitle>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-60">
              <SearchIcon className="pointer-events-none absolute top-2.5 start-3 size-4 text-muted-foreground" />
              <Input
                className="ps-9"
                placeholder={t.common.search}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <Select value={country} onValueChange={setCountry}>
              <SelectTrigger className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">{t.nodes.allCountries}</SelectItem>
                  {countries.map((c) => (
                    <SelectItem key={c.countryCode} value={c.countryCode}>
                      {c.countryName} ({c.countryCode})
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            {country !== "ALL" && (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleToggleCountry(true)}
                >
                  {t.nodes.enableAllCountry}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleToggleCountry(false)}
                >
                  {t.nodes.disableAllCountry}
                </Button>
              </div>
            )}
          </div>
        </CardHeader>

        <CardContent>
          {nodesQuery.isLoading ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : nodesQuery.isError ? (
            <Alert variant="destructive">
              <AlertTitle>{t.common.error}</AlertTitle>
              <AlertDescription>
                {nodesQuery.error instanceof Error
                  ? nodesQuery.error.message
                  : "Failed loading nodes"}
              </AlertDescription>
            </Alert>
          ) : nodes.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <GlobeIcon />
                </EmptyMedia>
                <EmptyTitle>{t.common.none}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.nodes.country}</TableHead>
                  <TableHead>{t.nodes.city}</TableHead>
                  <TableHead>{t.nodes.relayHost}</TableHead>
                  <TableHead>{t.nodes.upstreamHost}</TableHead>
                  <TableHead>{t.nodes.health}</TableHead>
                  <TableHead>{t.common.status}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {nodes.map((n) => (
                  <TableRow key={n.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Badge variant="secondary">{n.countryCode}</Badge>
                        <span className="font-medium">{n.countryName}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span>
                          {n.city} — {n.nick}
                        </span>
                        {n.pro === 1 && <Badge>Pro</Badge>}
                      </div>
                    </TableCell>
                    <TableCell dir="ltr" className="font-mono text-xs">
                      {n.relayHostname}
                    </TableCell>
                    <TableCell
                      dir="ltr"
                      className="font-mono text-xs text-muted-foreground"
                    >
                      {n.upstreamHostname}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {n.health !== null ? `${Math.round(n.health)}%` : "—"}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={n.enabled}
                        onCheckedChange={(checked) => {
                          void toggleMut
                            .mutateAsync({
                              scope: "node",
                              id: n.id,
                              enabled: checked,
                            })
                            .catch((err) =>
                              toast.error(
                                err instanceof Error
                                  ? err.message
                                  : "Update failed",
                              ),
                            );
                        }}
                      />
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
