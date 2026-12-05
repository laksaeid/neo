"use client";

import {
  CopyIcon,
  DownloadIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import React, { useState } from "react";
import { toast } from "sonner";
import { useLanguage } from "@/components/language-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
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
  useBulkCreateUsersMutation,
  useCreateUserMutation,
  useDeleteUserMutation,
  useResetUserTrafficMutation,
  useUpdateUserMutation,
  useUsersQuery,
  type SubUserDto,
} from "@/hooks/use-admin-queries";
import { formatBytes, formatDateTime } from "@/lib/format";

export default function UsersPage() {
  const { locale, t } = useLanguage();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const usersQuery = useUsersQuery(search, statusFilter);
  const createMut = useCreateUserMutation();
  const bulkMut = useBulkCreateUsersMutation();
  const updateMut = useUpdateUserMutation();
  const resetMut = useResetUserTrafficMutation();
  const deleteMut = useDeleteUserMutation();

  const [createOpen, setCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<SubUserDto | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<
    Array<{ username: string; password: string; accountHash: string }>
  >([]);

  const [formUsername, setFormUsername] = useState("");
  const [formPassword, setFormPassword] = useState("");
  const [formMaxDevices, setFormMaxDevices] = useState("2");
  const [formTrafficGb, setFormTrafficGb] = useState("-1");
  const [formExpiresDays, setFormExpiresDays] = useState("");
  const [formIsPremium, setFormIsPremium] = useState(true);
  const [formGenHash, setFormGenHash] = useState(true);
  const [formNote, setFormNote] = useState("");

  const [bulkPrefix, setBulkPrefix] = useState("vip");
  const [bulkCount, setBulkCount] = useState("10");
  const [bulkDevices, setBulkDevices] = useState("2");
  const [bulkTrafficGb, setBulkTrafficGb] = useState("50");
  const [bulkDays, setBulkDays] = useState("30");

  const openCreate = () => {
    setEditingUser(null);
    setFormUsername("");
    setFormPassword("");
    setFormMaxDevices("2");
    setFormTrafficGb("-1");
    setFormExpiresDays("30");
    setFormIsPremium(true);
    setFormGenHash(true);
    setFormNote("");
    setCreateOpen(true);
  };

  const openEdit = (u: SubUserDto) => {
    setEditingUser(u);
    setFormUsername(u.username);
    setFormPassword("");
    setFormMaxDevices(String(u.maxDevices));
    setFormTrafficGb(
      u.trafficMax < 0
        ? "-1"
        : String(Math.round(u.trafficMax / (1024 * 1024 * 1024))),
    );
    setFormExpiresDays("");
    setFormIsPremium(u.isPremium);
    setFormNote(u.note ?? "");
    setCreateOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const maxDevices = Number(formMaxDevices) || 2;
      const trafficMaxGb = Number(formTrafficGb);
      const expiresDays = formExpiresDays.trim()
        ? Number(formExpiresDays)
        : null;

      if (editingUser) {
        await updateMut.mutateAsync({
          id: editingUser.id,
          data: {
            ...(formPassword.trim() ? { password: formPassword } : {}),
            maxDevices,
            trafficMaxGb: Number.isFinite(trafficMaxGb) ? trafficMaxGb : -1,
            ...(expiresDays !== null ? { expiresDays } : {}),
            isPremium: formIsPremium,
            note: formNote || null,
          },
        });
        toast.success(locale === "fa" ? "کاربر ویرایش شد" : "User updated");
      } else {
        await createMut.mutateAsync({
          username: formUsername,
          password: formPassword,
          generateAccountHash: formGenHash,
          maxDevices,
          trafficMaxGb: Number.isFinite(trafficMaxGb) ? trafficMaxGb : -1,
          expiresDays,
          isPremium: formIsPremium,
          note: formNote,
        });
        toast.success(locale === "fa" ? "کاربر ساخته شد" : "User created");
      }
      setCreateOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed saving user");
    }
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await bulkMut.mutateAsync({
        prefix: bulkPrefix,
        count: Number(bulkCount) || 5,
        maxDevices: Number(bulkDevices) || 2,
        trafficMaxGb: Number(bulkTrafficGb),
        expiresDays: bulkDays.trim() ? Number(bulkDays) : null,
        isPremium: true,
      });
      setBulkResult(res.created);
      toast.success(
        locale === "fa"
          ? `${res.created.length} کاربر ساخته شد`
          : `Created ${res.created.length} users`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Bulk create failed");
    }
  };

  const downloadBulkCsv = () => {
    const rows = [
      "username,password,account_hash",
      ...bulkResult.map((r) => `${r.username},${r.password},${r.accountHash}`),
    ];
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `windscribe-users-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      toast.success(t.common.copied);
    } catch {
      toast.error("Copy failed");
    }
  };

  const users = usersQuery.data?.users ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">{t.users.title}</h1>
          <p className="text-sm text-muted-foreground">{t.users.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setBulkResult([]);
              setBulkOpen(true);
            }}
          >
            <UsersIcon data-icon="inline-start" />
            {t.users.bulkCreate}
          </Button>
          <Button onClick={openCreate}>
            <PlusIcon data-icon="inline-start" />
            {t.users.addUser}
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle>{t.users.title}</CardTitle>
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

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="1">{t.common.active}</SelectItem>
                  <SelectItem value="0">{t.common.disabled}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>

        <CardContent>
          {usersQuery.isLoading ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : usersQuery.isError ? (
            <Alert variant="destructive">
              <AlertTitle>{t.common.error}</AlertTitle>
              <AlertDescription>
                {usersQuery.error instanceof Error
                  ? usersQuery.error.message
                  : "Failed loading users"}
              </AlertDescription>
            </Alert>
          ) : users.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UsersIcon />
                </EmptyMedia>
                <EmptyTitle>{t.common.none}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.users.username}</TableHead>
                  <TableHead>{t.common.status}</TableHead>
                  <TableHead>{t.users.usage}</TableHead>
                  <TableHead>{t.users.devices}</TableHead>
                  <TableHead>{t.users.expires}</TableHead>
                  <TableHead>{t.common.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((u) => {
                  const pct =
                    u.trafficMax > 0
                      ? Math.min(
                          100,
                          Math.round((u.trafficUsed / u.trafficMax) * 100),
                        )
                      : 0;

                  return (
                    <TableRow key={u.id}>
                      <TableCell>
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{u.username}</span>
                            {u.isPremium && <Badge>Pro</Badge>}
                          </div>
                          {u.accountHash && (
                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <code dir="ltr">{u.accountHash}</code>
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                onClick={() => void handleCopy(u.accountHash!)}
                              >
                                <CopyIcon />
                                <span className="sr-only">{t.common.copy}</span>
                              </Button>
                            </div>
                          )}
                          {u.note && (
                            <span className="text-xs text-muted-foreground">
                              {u.note}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={u.status === 1}
                            onCheckedChange={(checked) => {
                              void updateMut
                                .mutateAsync({
                                  id: u.id,
                                  data: { status: checked ? 1 : 0 },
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
                          <Badge
                            variant={u.status === 1 ? "default" : "secondary"}
                          >
                            {u.status === 1
                              ? t.common.active
                              : t.common.disabled}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="min-w-40">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs tabular-nums">
                            <span>{formatBytes(u.trafficUsed)}</span>
                            <span className="text-muted-foreground">
                              {u.trafficMax < 0
                                ? t.common.unlimited
                                : formatBytes(u.trafficMax)}
                            </span>
                          </div>
                          {u.trafficMax > 0 && <Progress value={pct} />}
                        </div>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        <div className="flex flex-col gap-1">
                          <span>
                            {u.activeSessions} / {u.maxDevices}
                          </span>
                          {u.onlineIps.length > 0 && (
                            <span className="text-xs text-muted-foreground">
                              {u.onlineIps.length} IP online
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {u.expiresAt ? (
                          <div className="flex flex-col items-start gap-1">
                            <Badge
                              variant={
                                u.remainingDays === 0
                                  ? "destructive"
                                  : (u.remainingDays ?? 99) <= 3
                                    ? "outline"
                                    : "secondary"
                              }
                            >
                              {u.remainingDays === 0
                                ? locale === "fa"
                                  ? "منقضی‌شده"
                                  : "Expired"
                                : locale === "fa"
                                  ? `${u.remainingDays} روز مانده`
                                  : `${u.remainingDays}d left`}
                            </Badge>
                            <span>{formatDateTime(u.expiresAt, locale)}</span>
                          </div>
                        ) : (
                          <Badge variant="secondary">{t.common.unlimited}</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="icon-sm"
                            title={t.common.edit}
                            onClick={() => openEdit(u)}
                          >
                            <PencilIcon />
                            <span className="sr-only">{t.common.edit}</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="icon-sm"
                            title={t.users.resetTraffic}
                            onClick={() => {
                              void resetMut
                                .mutateAsync(u.id)
                                .then(() =>
                                  toast.success(t.users.resetTraffic),
                                );
                            }}
                          >
                            <RotateCcwIcon />
                            <span className="sr-only">
                              {t.users.resetTraffic}
                            </span>
                          </Button>
                          <Button
                            variant="destructive"
                            size="icon-sm"
                            onClick={() => setDeleteTarget(u.id)}
                          >
                            <Trash2Icon />
                            <span className="sr-only">{t.common.delete}</span>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingUser ? t.common.edit : t.users.addUser}
            </DialogTitle>
            <DialogDescription>{t.users.subtitle}</DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => void handleSaveUser(e)}
            className="flex flex-col gap-4"
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="u-name">{t.users.username}</FieldLabel>
                <Input
                  id="u-name"
                  dir="ltr"
                  value={formUsername}
                  onChange={(e) => setFormUsername(e.target.value)}
                  disabled={Boolean(editingUser)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="u-pass">{t.users.password}</FieldLabel>
                <Input
                  id="u-pass"
                  type="password"
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  required={!editingUser}
                />
                {editingUser && (
                  <FieldDescription>
                    {t.users.passwordEditHint}
                  </FieldDescription>
                )}
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel htmlFor="u-dev">{t.users.maxDevices}</FieldLabel>
                  <Input
                    id="u-dev"
                    type="number"
                    min={1}
                    value={formMaxDevices}
                    onChange={(e) => setFormMaxDevices(e.target.value)}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="u-gb">
                    {t.users.trafficMaxGb}
                  </FieldLabel>
                  <Input
                    id="u-gb"
                    type="number"
                    min={-1}
                    value={formTrafficGb}
                    onChange={(e) => setFormTrafficGb(e.target.value)}
                    required
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="u-days">{t.users.expiresDays}</FieldLabel>
                <Input
                  id="u-days"
                  type="number"
                  min={1}
                  value={formExpiresDays}
                  onChange={(e) => setFormExpiresDays(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="u-note">{t.users.note}</FieldLabel>
                <Input
                  id="u-note"
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                />
              </Field>
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor="u-pro">{t.users.isPremium}</FieldLabel>
                </FieldContent>
                <Switch
                  id="u-pro"
                  checked={formIsPremium}
                  onCheckedChange={setFormIsPremium}
                />
              </Field>
              {!editingUser && (
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldLabel htmlFor="u-hash">
                      {t.users.generateHash}
                    </FieldLabel>
                  </FieldContent>
                  <Switch
                    id="u-hash"
                    checked={formGenHash}
                    onCheckedChange={setFormGenHash}
                  />
                </Field>
              )}
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                {t.common.cancel}
              </Button>
              <Button
                type="submit"
                disabled={createMut.isPending || updateMut.isPending}
              >
                {(createMut.isPending || updateMut.isPending) && (
                  <Spinner data-icon="inline-start" />
                )}
                {editingUser ? t.common.save : t.common.create}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t.users.bulkCreate}</DialogTitle>
            <DialogDescription>{t.users.subtitle}</DialogDescription>
          </DialogHeader>

          {bulkResult.length > 0 ? (
            <div className="flex flex-col gap-4">
              <div className="max-h-64 overflow-auto rounded-lg border border-border p-3 font-mono text-xs">
                {bulkResult.map((r) => (
                  <div key={r.username} dir="ltr" className="py-1">
                    {r.username} / {r.password} / {r.accountHash}
                  </div>
                ))}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setBulkOpen(false)}>
                  {t.common.cancel}
                </Button>
                <Button onClick={downloadBulkCsv}>
                  <DownloadIcon data-icon="inline-start" />
                  {t.users.downloadCsv}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleBulkSubmit(e)}
              className="flex flex-col gap-4"
            >
              <FieldGroup>
                <div className="grid grid-cols-2 gap-3">
                  <Field>
                    <FieldLabel htmlFor="b-prefix">
                      {t.users.bulkPrefix}
                    </FieldLabel>
                    <Input
                      id="b-prefix"
                      dir="ltr"
                      value={bulkPrefix}
                      onChange={(e) => setBulkPrefix(e.target.value)}
                      required
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="b-count">
                      {t.users.bulkCount}
                    </FieldLabel>
                    <Input
                      id="b-count"
                      type="number"
                      min={1}
                      max={100}
                      value={bulkCount}
                      onChange={(e) => setBulkCount(e.target.value)}
                      required
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <Field>
                    <FieldLabel htmlFor="b-dev">
                      {t.users.maxDevices}
                    </FieldLabel>
                    <Input
                      id="b-dev"
                      type="number"
                      min={1}
                      value={bulkDevices}
                      onChange={(e) => setBulkDevices(e.target.value)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="b-gb">
                      {t.users.trafficMaxGb}
                    </FieldLabel>
                    <Input
                      id="b-gb"
                      type="number"
                      min={-1}
                      value={bulkTrafficGb}
                      onChange={(e) => setBulkTrafficGb(e.target.value)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="b-days">
                      {t.users.expiresDays}
                    </FieldLabel>
                    <Input
                      id="b-days"
                      type="number"
                      min={1}
                      value={bulkDays}
                      onChange={(e) => setBulkDays(e.target.value)}
                    />
                  </Field>
                </div>
              </FieldGroup>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setBulkOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" disabled={bulkMut.isPending}>
                  {bulkMut.isPending && <Spinner data-icon="inline-start" />}
                  {t.common.create}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.common.confirmDelete}</AlertDialogTitle>
            <AlertDialogDescription>{t.users.deleteDesc}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.common.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!deleteTarget) return;
                void deleteMut
                  .mutateAsync(deleteTarget)
                  .then(() => {
                    toast.success(locale === "fa" ? "حذف شد" : "Deleted");
                    setDeleteTarget(null);
                  })
                  .catch((err) =>
                    toast.error(err instanceof Error ? err.message : "Delete failed"),
                  );
              }}
            >
              {t.common.delete}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
