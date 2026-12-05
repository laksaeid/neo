"use client";

import {
  CheckCircle2Icon,
  CreditCardIcon,
  EyeIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  XCircleIcon,
} from "lucide-react";
import React, { useState } from "react";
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
  useApprovePaymentMutation,
  usePaymentsQuery,
  useRefundPaymentMutation,
  useRejectPaymentMutation,
  type PaymentOrderDto,
} from "@/hooks/use-admin-queries";
import { formatToman, formatTomanEn } from "@/lib/bot-pricing";
import { formatDateTime } from "@/lib/format";

export default function PaymentsPage() {
  const { locale, t } = useLanguage();
  const [statusFilter, setStatusFilter] = useState("all");
  const paymentsQuery = usePaymentsQuery(statusFilter);
  const approveMut = useApprovePaymentMutation();
  const rejectMut = useRejectPaymentMutation();
  const refundMut = useRefundPaymentMutation();

  const [previewOrder, setPreviewOrder] = useState<PaymentOrderDto | null>(
    null,
  );
  const [rejectTarget, setRejectTarget] = useState<PaymentOrderDto | null>(
    null,
  );
  const [rejectReason, setRejectReason] = useState("");

  const [refundTarget, setRefundTarget] = useState<PaymentOrderDto | null>(
    null,
  );
  const [refundReason, setRefundReason] = useState("");
  const [refundCreditWallet, setRefundCreditWallet] = useState(true);
  const [refundRevokeSub, setRefundRevokeSub] = useState(false);

  const stats = paymentsQuery.data?.stats;
  const orders = paymentsQuery.data?.orders ?? [];

  const statusBadge = (status: string) => {
    if (status === "approved") {
      return <Badge>{locale === "fa" ? "تأیید شده" : "Approved"}</Badge>;
    }
    if (status === "pending_review") {
      return (
        <Badge variant="outline">
          {locale === "fa" ? "در انتظار تأیید" : "Pending Review"}
        </Badge>
      );
    }
    if (status === "rejected") {
      return (
        <Badge variant="destructive">
          {locale === "fa" ? "رد شده" : "Rejected"}
        </Badge>
      );
    }
    if (status === "refunded") {
      return (
        <Badge variant="outline">
          {locale === "fa" ? "استرداد شده" : "Refunded"}
        </Badge>
      );
    }
    if (status === "cancelled") {
      return (
        <Badge variant="secondary">
          {locale === "fa" ? "لغوشده" : "Cancelled"}
        </Badge>
      );
    }
    return (
      <Badge variant="secondary">
        {locale === "fa" ? "در انتظار فیش" : "Awaiting Receipt"}
      </Badge>
    );
  };

  const handleApprove = async (order: PaymentOrderDto) => {
    try {
      const res = await approveMut.mutateAsync(order.id);
      toast.success(
        locale === "fa"
          ? `سفارش ${res.orderCode} تأیید شد${res.username ? ` (${res.username})` : ""}`
          : `Approved ${res.orderCode}${res.username ? ` (${res.username})` : ""}`,
      );
      setPreviewOrder(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Approve failed");
    }
  };

  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    try {
      const res = await rejectMut.mutateAsync({
        id: rejectTarget.id,
        reason: rejectReason,
      });
      toast.success(
        locale === "fa"
          ? `سفارش ${res.orderCode} رد شد`
          : `Rejected ${res.orderCode}`,
      );
      setRejectTarget(null);
      setRejectReason("");
      setPreviewOrder(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reject failed");
    }
  };

  const openRefundDialog = (order: PaymentOrderDto) => {
    setRefundReason("");
    setRefundCreditWallet(true);
    setRefundRevokeSub(false);
    setRefundTarget(order);
  };

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget) return;
    try {
      const res = await refundMut.mutateAsync({
        id: refundTarget.id,
        reason: refundReason,
        creditWallet: refundCreditWallet,
        revokeSubscription:
          refundTarget.orderType === "subscription" ? refundRevokeSub : false,
      });
      toast.success(
        locale === "fa"
          ? `استرداد سفارش ${res.orderCode} با موفقیت انجام شد`
          : `Refunded ${res.orderCode}`,
      );
      setRefundTarget(null);
      setRefundReason("");
      setPreviewOrder(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Refund failed");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">
            {locale === "fa"
              ? "مدیریت پرداخت‌ها و استرداد وجه"
              : "Payments & Refunds"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {locale === "fa"
              ? "بررسی فیش‌های کارت به کارت، شارژ کیف پول، فعال‌سازی خودکار اشتراک و بازگشت وجه"
              : "Review card receipts, wallet top-ups, automatic activation, and payment refunds"}
          </p>
        </div>

        <Button
          variant="outline"
          onClick={() => void paymentsQuery.refetch()}
          disabled={paymentsQuery.isFetching}
        >
          {paymentsQuery.isFetching ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <RefreshCwIcon data-icon="inline-start" />
          )}
          {t.common.refresh}
        </Button>
      </div>

      {stats && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>
                {locale === "fa" ? "در انتظار بررسی" : "Pending Review"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums">
                {stats.pendingCount}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription>
                {locale === "fa" ? "سفارش‌های تأییدشده" : "Approved Orders"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums">
                {stats.approvedCount}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription>
                {locale === "fa"
                  ? "مجموع فروش تأییدشده"
                  : "Total Approved Revenue"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums">
                {locale === "fa"
                  ? formatToman(stats.totalRevenueToman)
                  : formatTomanEn(stats.totalRevenueToman)}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription>
                {locale === "fa" ? "سفارش‌های مستردشده" : "Refunded Orders"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-0.5">
                <span className="text-2xl font-bold tabular-nums">
                  {stats.refundedCount}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {locale === "fa"
                    ? formatToman(stats.totalRefundedToman)
                    : formatTomanEn(stats.totalRefundedToman)}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle>{t.nav.payments}</CardTitle>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">
                  {locale === "fa" ? "همه وضعیت‌ها" : "All Statuses"}
                </SelectItem>
                <SelectItem value="pending_review">
                  {locale === "fa" ? "در انتظار تأیید" : "Pending Review"}
                </SelectItem>
                <SelectItem value="approved">
                  {locale === "fa" ? "تأیید شده" : "Approved"}
                </SelectItem>
                <SelectItem value="refunded">
                  {locale === "fa" ? "استرداد شده" : "Refunded"}
                </SelectItem>
                <SelectItem value="rejected">
                  {locale === "fa" ? "رد شده" : "Rejected"}
                </SelectItem>
                <SelectItem value="pending_receipt">
                  {locale === "fa" ? "در انتظار فیش" : "Awaiting Receipt"}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </CardHeader>

        <CardContent>
          {paymentsQuery.isLoading ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : paymentsQuery.isError ? (
            <Alert variant="destructive">
              <AlertTitle>{t.common.error}</AlertTitle>
              <AlertDescription>
                {paymentsQuery.error instanceof Error
                  ? paymentsQuery.error.message
                  : "Failed loading payments"}
              </AlertDescription>
            </Alert>
          ) : orders.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CreditCardIcon />
                </EmptyMedia>
                <EmptyTitle>{t.common.none}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{locale === "fa" ? "کد سفارش" : "Order"}</TableHead>
                  <TableHead>
                    {locale === "fa" ? "کاربر تلگرام" : "Telegram"}
                  </TableHead>
                  <TableHead>{locale === "fa" ? "نوع / پلن" : "Type / Plan"}</TableHead>
                  <TableHead>{locale === "fa" ? "مبلغ" : "Amount"}</TableHead>
                  <TableHead>{t.common.status}</TableHead>
                  <TableHead>{locale === "fa" ? "تاریخ" : "Created"}</TableHead>
                  <TableHead>{t.common.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <code dir="ltr" className="text-xs font-semibold">
                          {o.orderCode}
                        </code>
                        {o.vpnUsername && (
                          <span className="text-xs text-muted-foreground">
                            VPN: {o.vpnUsername}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-0.5 text-xs">
                        <span className="font-medium">
                          {o.tgUsername
                            ? `@${o.tgUsername}`
                            : o.tgFirstName || o.telegramId}
                        </span>
                        <span dir="ltr" className="text-muted-foreground">
                          {o.telegramId}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {o.orderType === "wallet_topup" ? (
                          <Badge variant="secondary">
                            {locale === "fa" ? "شارژ کیف پول" : "Wallet Top-up"}
                          </Badge>
                        ) : (
                          <>
                            <span>
                              {o.months}m / {o.maxDevices}d
                            </span>
                            {o.isRenewal && (
                              <Badge variant="secondary">
                                {locale === "fa" ? "تمدید" : "Renew"}
                              </Badge>
                            )}
                          </>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs font-semibold tabular-nums">
                      <div className="flex flex-col gap-0.5">
                        <span>
                          {locale === "fa"
                            ? formatToman(o.amountToman)
                            : formatTomanEn(o.amountToman)}
                        </span>
                        {o.walletUsedToman > 0 && (
                          <span className="text-[11px] font-normal text-muted-foreground">
                            {locale === "fa"
                              ? `کیف پول: ${formatToman(o.walletUsedToman)}`
                              : `Wallet: ${formatTomanEn(o.walletUsedToman)}`}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        {statusBadge(o.status)}
                        {o.refundedBy ? (
                          <span className="text-[11px] text-muted-foreground">
                            {o.refundedBy}
                          </span>
                        ) : (
                          o.reviewedBy && (
                            <span className="text-[11px] text-muted-foreground">
                              {o.reviewedBy}
                            </span>
                          )
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(o.createdAt, locale)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        {(o.hasReceiptPhoto || o.receiptText) && (
                          <Button
                            variant="outline"
                            size="icon-sm"
                            title={
                              locale === "fa" ? "مشاهده فیش" : "View Receipt"
                            }
                            onClick={() => setPreviewOrder(o)}
                          >
                            <EyeIcon />
                            <span className="sr-only">View Receipt</span>
                          </Button>
                        )}
                        {o.status === "pending_review" && (
                          <>
                            <Button
                              size="sm"
                              disabled={approveMut.isPending}
                              onClick={() => void handleApprove(o)}
                            >
                              <CheckCircle2Icon data-icon="inline-start" />
                              {locale === "fa" ? "تأیید" : "Approve"}
                            </Button>
                            <Button
                              variant="destructive"
                              size="sm"
                              onClick={() => {
                                setRejectReason("");
                                setRejectTarget(o);
                              }}
                            >
                              <XCircleIcon data-icon="inline-start" />
                              {locale === "fa" ? "رد" : "Reject"}
                            </Button>
                          </>
                        )}
                        {o.status === "approved" && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openRefundDialog(o)}
                          >
                            <RotateCcwIcon data-icon="inline-start" />
                            {locale === "fa" ? "استرداد" : "Refund"}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(previewOrder)}
        onOpenChange={(open) => {
          if (!open) setPreviewOrder(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{previewOrder?.orderCode}</DialogTitle>
            <DialogDescription>
              {previewOrder
                ? previewOrder.orderType === "wallet_topup"
                  ? `${locale === "fa" ? "شارژ کیف پول" : "Wallet Top-up"} — ${formatToman(previewOrder.amountToman)}`
                  : `${previewOrder.months}m / ${previewOrder.maxDevices}d — ${formatToman(previewOrder.amountToman)}`
                : ""}
            </DialogDescription>
          </DialogHeader>

          {previewOrder && (
            <div className="flex flex-col gap-4">
              {previewOrder.hasReceiptPhoto && (
                <div className="overflow-hidden rounded-lg border border-border bg-secondary/30">
                  <img
                    src={`/api/admin/payments/${previewOrder.id}/receipt`}
                    alt={previewOrder.orderCode}
                    className="max-h-96 w-full object-contain"
                  />
                </div>
              )}
              {previewOrder.receiptText && (
                <div className="rounded-lg border border-border bg-secondary/40 p-3 text-sm">
                  {previewOrder.receiptText}
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            {previewOrder?.status === "pending_review" && (
              <>
                <Button
                  variant="destructive"
                  onClick={() => {
                    setRejectReason("");
                    setRejectTarget(previewOrder);
                  }}
                >
                  <XCircleIcon data-icon="inline-start" />
                  {locale === "fa" ? "رد" : "Reject"}
                </Button>
                <Button
                  disabled={approveMut.isPending}
                  onClick={() => void handleApprove(previewOrder)}
                >
                  {approveMut.isPending ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <CheckCircle2Icon data-icon="inline-start" />
                  )}
                  {locale === "fa" ? "تأیید و فعال‌سازی" : "Approve & Activate"}
                </Button>
              </>
            )}
            {previewOrder?.status === "approved" && (
              <Button
                variant="outline"
                onClick={() => openRefundDialog(previewOrder)}
              >
                <RotateCcwIcon data-icon="inline-start" />
                {locale === "fa" ? "استرداد وجه" : "Refund Order"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {locale === "fa" ? "رد کردن پرداخت" : "Reject Payment"}{" "}
              {rejectTarget?.orderCode}
            </DialogTitle>
            <DialogDescription>
              {locale === "fa"
                ? "علت رد برای کاربر در تلگرام ارسال می‌شود."
                : "Reason will be sent to the user on Telegram."}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => void handleReject(e)}
            className="flex flex-col gap-4"
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="rej-reason">
                  {locale === "fa" ? "علت رد (اختیاری)" : "Reason (optional)"}
                </FieldLabel>
                <Input
                  id="rej-reason"
                  placeholder={
                    locale === "fa"
                      ? "مثلاً: مبلغ واریزی صحیح نیست"
                      : "e.g. Amount mismatch"
                  }
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                />
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRejectTarget(null)}
              >
                {t.common.cancel}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={rejectMut.isPending}
              >
                {rejectMut.isPending && <Spinner data-icon="inline-start" />}
                {locale === "fa" ? "رد سفارش" : "Reject Order"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(refundTarget)}
        onOpenChange={(open) => {
          if (!open) setRefundTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {locale === "fa" ? "استرداد سفارش" : "Refund Order"}{" "}
              {refundTarget?.orderCode}
            </DialogTitle>
            <DialogDescription>
              {refundTarget
                ? locale === "fa"
                  ? `مبلغ سفارش: ${formatToman(refundTarget.amountToman)}`
                  : `Order amount: ${formatTomanEn(refundTarget.amountToman)}`
                : ""}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => void handleRefund(e)}
            className="flex flex-col gap-4"
          >
            <FieldGroup>
              {refundTarget?.orderType === "subscription" && (
                <>
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldLabel htmlFor="refund-credit-wallet">
                        {locale === "fa"
                          ? "واریز مبلغ به کیف پول کاربر"
                          : "Credit refund to user wallet"}
                      </FieldLabel>
                      <FieldDescription>
                        {locale === "fa"
                          ? "مبلغ سفارش به موجودی کیف پول کاربر در ربات اضافه شود"
                          : "Add full order value back to Telegram wallet balance"}
                      </FieldDescription>
                    </FieldContent>
                    <Switch
                      id="refund-credit-wallet"
                      checked={refundCreditWallet}
                      onCheckedChange={setRefundCreditWallet}
                    />
                  </Field>

                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldLabel htmlFor="refund-revoke-sub">
                        {locale === "fa"
                          ? "لغو / برگشت زمان اشتراک VPN"
                          : "Roll back / revoke VPN subscription"}
                      </FieldLabel>
                      <FieldDescription>
                        {locale === "fa"
                          ? "روزهای اضافه شده کم و در صورت اتمام اعتبار، نشست‌های فعال قطع شود"
                          : "Deduct added days and kick active relay sessions if expired"}
                      </FieldDescription>
                    </FieldContent>
                    <Switch
                      id="refund-revoke-sub"
                      checked={refundRevokeSub}
                      onCheckedChange={setRefundRevokeSub}
                    />
                  </Field>
                </>
              )}

              {refundTarget?.orderType === "wallet_topup" && (
                <Alert>
                  <AlertTitle>
                    {locale === "fa" ? "استرداد شارژ کیف پول" : "Wallet Top-up Refund"}
                  </AlertTitle>
                  <AlertDescription>
                    {locale === "fa"
                      ? "با تأیید استرداد، مبلغ شارژ از موجودی کیف پول کاربر در ربات کسر می‌شود."
                      : "Refunding this top-up deducts the credited amount from the user's bot wallet."}
                  </AlertDescription>
                </Alert>
              )}

              <Field>
                <FieldLabel htmlFor="refund-reason">
                  {locale === "fa"
                    ? "توضیحات استرداد (اختیاری)"
                    : "Refund Reason (optional)"}
                </FieldLabel>
                <Input
                  id="refund-reason"
                  placeholder={
                    locale === "fa"
                      ? "مثلاً: درخواست کاربر برای بازگشت وجه"
                      : "e.g. Customer requested refund"
                  }
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                />
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRefundTarget(null)}
              >
                {t.common.cancel}
              </Button>
              <Button type="submit" disabled={refundMut.isPending}>
                {refundMut.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <RotateCcwIcon data-icon="inline-start" />
                )}
                {locale === "fa" ? "تأیید استرداد وجه" : "Confirm Refund"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
