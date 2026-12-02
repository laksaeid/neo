"use client";

import {
  KeyRoundIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import React, { useState } from "react";
import { toast } from "sonner";
import { CaptchaSlider, type CaptchaTrail } from "@/components/captcha-slider";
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
  CardDescription,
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
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useAddMasterMutation,
  useCompleteMasterLoginMutation,
  useDeleteMasterMutation,
  useMasterAccountsQuery,
  useSyncMasterMutation,
  useToggleMasterMutation,
} from "@/hooks/use-admin-queries";
import { formatDateTime } from "@/lib/format";

export default function MasterAccountsPage() {
  const { locale, t } = useLanguage();
  const mastersQuery = useMasterAccountsQuery();
  const addMut = useAddMasterMutation();
  const completeMut = useCompleteMasterLoginMutation();
  const syncMut = useSyncMasterMutation();
  const toggleMut = useToggleMasterMutation();
  const deleteMut = useDeleteMasterMutation();

  const [addOpen, setAddOpen] = useState(false);
  const [authTab, setAuthTab] = useState<"login" | "session_hash">("login");
  const [label, setLabel] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [twoFa, setTwoFa] = useState("");
  const [sessionHash, setSessionHash] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [pendingCaptcha, setPendingCaptcha] = useState<{
    secureToken: string;
    background: string;
    slider: string;
    top: number;
    workingApi?: string;
  } | null>(null);

  const resetForm = () => {
    setLabel("");
    setUsername("");
    setPassword("");
    setTwoFa("");
    setSessionHash("");
    setPendingCaptcha(null);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload =
        authTab === "login"
          ? { mode: "login", label, username, password, twoFa }
          : { mode: "session_hash", label, sessionAuthHash: sessionHash };

      const res = await addMut.mutateAsync(payload);
      if (
        res.requiresCaptcha &&
        res.secureToken &&
        res.captcha?.background &&
        res.captcha?.slider
      ) {
        setPendingCaptcha({
          secureToken: res.secureToken,
          background: res.captcha.background,
          slider: res.captcha.slider,
          top: res.captcha.top ?? 0,
          workingApi: res.workingApi,
        });
        return;
      }
      toast.success(
        locale === "fa"
          ? `اکانت اصلی متصل شد (${res.syncedNodes ?? 0} نود)`
          : `Master account connected (${res.syncedNodes ?? 0} nodes)`,
      );
      setAddOpen(false);
      resetForm();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed adding master");
    }
  };

  const handleCaptchaComplete = async (
    solution: number,
    trail: CaptchaTrail,
  ) => {
    if (!pendingCaptcha) return;
    try {
      const res = await completeMut.mutateAsync({
        label,
        username,
        password,
        secureToken: pendingCaptcha.secureToken,
        twoFa,
        captchaSolution: solution,
        captchaTrail: trail,
        workingApi: pendingCaptcha.workingApi,
      });
      toast.success(
        locale === "fa"
          ? `اکانت اصلی متصل شد (${res.syncedNodes} نود)`
          : `Master account connected (${res.syncedNodes} nodes)`,
      );
      setAddOpen(false);
      resetForm();
    } catch (err) {
      setPendingCaptcha(null);
      toast.error(err instanceof Error ? err.message : "Captcha login failed");
    }
  };

  const handleSync = async (id: string) => {
    try {
      const res = await syncMut.mutateAsync(id);
      toast.success(
        locale === "fa"
          ? `${res.syncedNodes} نود همگام‌سازی شد`
          : `Synced ${res.syncedNodes} nodes`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sync failed");
    }
  };

  const accounts = mastersQuery.data?.accounts ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">
            {t.master.title}
          </h1>
          <p className="text-sm text-muted-foreground">{t.master.subtitle}</p>
        </div>

        <Button
          onClick={() => {
            resetForm();
            setAddOpen(true);
          }}
        >
          <PlusIcon data-icon="inline-start" />
          {t.master.addAccount}
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.master.title}</CardTitle>
          <CardDescription>{t.master.subtitle}</CardDescription>
        </CardHeader>
        <CardContent>
          {mastersQuery.isLoading ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : mastersQuery.isError ? (
            <Alert variant="destructive">
              <AlertTitle>{t.common.error}</AlertTitle>
              <AlertDescription>
                {mastersQuery.error instanceof Error
                  ? mastersQuery.error.message
                  : "Failed to load master accounts"}
              </AlertDescription>
            </Alert>
          ) : accounts.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KeyRoundIcon />
                </EmptyMedia>
                <EmptyTitle>{t.dashboard.noMasterYet}</EmptyTitle>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  size="sm"
                  onClick={() => {
                    resetForm();
                    setAddOpen(true);
                  }}
                >
                  <PlusIcon data-icon="inline-start" />
                  {t.master.addAccount}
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
                  <TableHead>{t.common.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {accounts.map((acc) => (
                  <TableRow key={acc.id}>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{acc.label}</span>
                          <Badge variant={acc.isPremium ? "default" : "secondary"}>
                            {acc.isPremium
                              ? t.master.proAccount
                              : t.master.freeAccount}
                          </Badge>
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {acc.username}
                          {acc.workingApi ? ` • ${acc.workingApi}` : ""}
                        </span>
                        {acc.lastError && (
                          <span className="text-xs text-destructive">
                            {acc.lastError}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={acc.status === 1}
                          onCheckedChange={(checked) => {
                            void toggleMut.mutateAsync({
                              id: acc.id,
                              status: checked ? 1 : 0,
                            });
                          }}
                        />
                        <Badge
                          variant={
                            acc.status === 1
                              ? "default"
                              : acc.status === 2
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {acc.status === 1
                            ? t.common.active
                            : acc.status === 2
                              ? t.common.error
                              : t.common.disabled}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {acc.nodesCount}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(acc.lastSyncedAt, locale)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={syncMut.isPending}
                          onClick={() => void handleSync(acc.id)}
                        >
                          {syncMut.isPending ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <RefreshCwIcon data-icon="inline-start" />
                          )}
                          {t.master.sync}
                        </Button>
                        <Button
                          variant="destructive"
                          size="icon"
                          onClick={() => setDeleteTarget(acc.id)}
                        >
                          <Trash2Icon />
                          <span className="sr-only">{t.common.delete}</span>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t.master.addAccount}</DialogTitle>
            <DialogDescription>{t.master.subtitle}</DialogDescription>
          </DialogHeader>

          {pendingCaptcha ? (
            <div className="flex flex-col gap-3">
              {completeMut.isPending && (
                <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Spinner />
                  <span>{t.common.loading}</span>
                </div>
              )}
              <CaptchaSlider
                background={pendingCaptcha.background}
                slider={pendingCaptcha.slider}
                top={pendingCaptcha.top}
                locale={locale}
                onComplete={(sol, trail) => void handleCaptchaComplete(sol, trail)}
                onCancel={() => setPendingCaptcha(null)}
              />
            </div>
          ) : (
            <form onSubmit={(e) => void handleAddSubmit(e)} className="flex flex-col gap-4">
              <Tabs
                value={authTab}
                onValueChange={(v) =>
                  setAuthTab(v === "session_hash" ? "session_hash" : "login")
                }
              >
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="login">{t.master.tabLogin}</TabsTrigger>
                  <TabsTrigger value="session_hash">
                    {t.master.tabHash}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="login" className="pt-3">
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="m-label">{t.master.label}</FieldLabel>
                      <Input
                        id="m-label"
                        placeholder={t.master.labelPlaceholder}
                        value={label}
                        onChange={(e) => setLabel(e.target.value)}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="m-user">
                        {t.master.username}
                      </FieldLabel>
                      <Input
                        id="m-user"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="m-pass">
                        {t.master.password}
                      </FieldLabel>
                      <Input
                        id="m-pass"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="m-2fa">{t.master.twoFa}</FieldLabel>
                      <Input
                        id="m-2fa"
                        value={twoFa}
                        onChange={(e) => setTwoFa(e.target.value)}
                      />
                    </Field>
                  </FieldGroup>
                </TabsContent>

                <TabsContent value="session_hash" className="pt-3">
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="mh-label">{t.master.label}</FieldLabel>
                      <Input
                        id="mh-label"
                        placeholder={t.master.labelPlaceholder}
                        value={label}
                        onChange={(e) => setLabel(e.target.value)}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="mh-hash">
                        {t.master.sessionHash}
                      </FieldLabel>
                      <Input
                        id="mh-hash"
                        dir="ltr"
                        value={sessionHash}
                        onChange={(e) => setSessionHash(e.target.value)}
                        required
                      />
                    </Field>
                  </FieldGroup>
                </TabsContent>
              </Tabs>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAddOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" disabled={addMut.isPending}>
                  {addMut.isPending && <Spinner data-icon="inline-start" />}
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
            <AlertDialogDescription>
              {t.master.deleteDesc}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.common.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!deleteTarget) return;
                void deleteMut
                  .mutateAsync(deleteTarget)
                  .then(() => {
                    toast.success(
                      locale === "fa" ? "حذف شد" : "Deleted",
                    );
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
