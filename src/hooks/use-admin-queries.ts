"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adminFetch } from "@/lib/admin-api";

export interface SystemConfigDto {
  id: string;
  dataPlaneMode: "relay" | "direct";
  relayBaseDomain: string;
  relayPort: number;
  maxDevicesPolicy: "strict" | "evict_oldest";
  locHash: string;
  locRev: number;
  autoSyncMinutes: number;
  updatedAt: string;
}

export interface DashboardDto {
  config: SystemConfigDto;
  stats: {
    totalUsers: number;
    activeUsers: number;
    activeSessions: number;
    totalTrafficBytes: number;
    masterAccounts: number;
    enabledNodes: number;
    totalNodes: number;
  };
  masters: Array<{
    id: string;
    label: string;
    username: string;
    isPremium: boolean;
    status: number;
    lastError: string | null;
    lastSyncedAt: string | null;
    nodesCount: number;
  }>;
  recentSessions: Array<{
    id: string;
    userId: string;
    username: string;
    tunnelUsername: string;
    lastIp: string | null;
    lastSeenAt: string;
    createdAt: string;
  }>;
}

export interface MasterAccountDto {
  id: string;
  label: string;
  username: string;
  locHash: string;
  locRev: number;
  isPremium: boolean;
  workingApi: string | null;
  status: number;
  lastError: string | null;
  lastSyncedAt: string | null;
  hasProxyCreds: boolean;
  nodesCount: number;
  createdAt: string;
}

export interface SubUserDto {
  id: string;
  username: string;
  accountHash: string | null;
  note: string | null;
  status: number;
  isPremium: boolean;
  maxDevices: number;
  trafficUsed: number;
  trafficMax: number;
  expiresAt: string | null;
  remainingDays: number | null;
  createdAt: string;
  activeSessions: number;
  onlineIps: string[];
}

export interface SessionDto {
  id: string;
  userId: string;
  username: string;
  maxDevices: number;
  userStatus: number;
  tunnelUsername: string;
  lastIp: string | null;
  userAgent: string | null;
  onlineIps: string[];
  createdAt: string;
  lastSeenAt: string;
  revokedAt: string | null;
}

export interface NodeDto {
  id: string;
  countryId: number;
  countryName: string;
  countryCode: string;
  dcId: number;
  city: string;
  nick: string;
  pro: number;
  health: number | null;
  upstreamHostname: string;
  relayHostname: string;
  enabled: boolean;
  masterLabel: string;
}

export const queryKeys = {
  me: ["admin", "me"] as const,
  dashboard: ["admin", "dashboard"] as const,
  masters: ["admin", "masters"] as const,
  users: (q: string, status: string) => ["admin", "users", q, status] as const,
  sessions: (includeRevoked: boolean) =>
    ["admin", "sessions", includeRevoked] as const,
  nodes: (q: string, country: string) =>
    ["admin", "nodes", q, country] as const,
  settings: ["admin", "settings"] as const,
  bot: ["admin", "bot"] as const,
  releases: ["admin", "releases"] as const,
  payments: (status: string) => ["admin", "payments", status] as const,
};

export function useAdminMeQuery() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: () => adminFetch<{ admin: { id: string; username: string } }>("/api/admin/auth/me"),
  });
}

export function useAdminLoginMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { username: string; password: string }) =>
      adminFetch<{ admin: { id: string; username: string } }>("/api/admin/auth/login", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

export function useAdminLogoutMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      adminFetch<{ ok: boolean }>("/api/admin/auth/logout", {
        method: "POST",
      }),
    onSuccess: () => {
      qc.clear();
    },
  });
}

export function useDashboardQuery() {
  return useQuery({
    queryKey: queryKeys.dashboard,
    queryFn: () => adminFetch<DashboardDto>("/api/admin/dashboard"),
    refetchInterval: 15_000,
  });
}

export function useMasterAccountsQuery() {
  return useQuery({
    queryKey: queryKeys.masters,
    queryFn: () =>
      adminFetch<{ accounts: MasterAccountDto[] }>("/api/admin/master"),
  });
}

export function useAddMasterMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      adminFetch<{
        requiresCaptcha?: boolean;
        secureToken?: string;
        captcha?: { background?: string; slider?: string; top?: number };
        workingApi?: string;
        accountId?: string;
        syncedNodes?: number;
      }>("/api/admin/master", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      if (!res.requiresCaptcha) {
        void qc.invalidateQueries({ queryKey: queryKeys.masters });
        void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
        void qc.invalidateQueries({ queryKey: ["admin", "nodes"] });
      }
    },
  });
}

export function useCompleteMasterLoginMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      label: string;
      username: string;
      password: string;
      secureToken: string;
      twoFa?: string;
      captchaSolution: number;
      captchaTrail: { x: number[]; y: number[] };
      workingApi?: string;
    }) =>
      adminFetch<{ accountId: string; syncedNodes: number }>(
        "/api/admin/master/complete-login",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.masters });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
      void qc.invalidateQueries({ queryKey: ["admin", "nodes"] });
    },
  });
}

export function useSyncMasterMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      adminFetch<{ syncedNodes: number; isPremium: boolean }>(
        `/api/admin/master/${id}/sync`,
        { method: "POST" },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.masters });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
      void qc.invalidateQueries({ queryKey: ["admin", "nodes"] });
    },
  });
}

export function useToggleMasterMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { id: string; status: number }) =>
      adminFetch(`/api/admin/master/${payload.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: payload.status }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.masters });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useDeleteMasterMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      adminFetch(`/api/admin/master/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.masters });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
      void qc.invalidateQueries({ queryKey: ["admin", "nodes"] });
    },
  });
}

export function useUsersQuery(q: string, status: string) {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (status !== "all") params.set("status", status);
  return useQuery({
    queryKey: queryKeys.users(q, status),
    queryFn: () =>
      adminFetch<{ users: SubUserDto[] }>(
        `/api/admin/users?${params.toString()}`,
      ),
  });
}

export function useCreateUserMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      adminFetch("/api/admin/users", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useBulkCreateUsersMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      adminFetch<{
        created: Array<{
          username: string;
          password: string;
          accountHash: string;
        }>;
      }>("/api/admin/users/bulk", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useUpdateUserMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { id: string; data: Record<string, unknown> }) =>
      adminFetch(`/api/admin/users/${payload.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload.data),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      void qc.invalidateQueries({ queryKey: ["admin", "sessions"] });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useResetUserTrafficMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      adminFetch(`/api/admin/users/${id}/reset-traffic`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useDeleteUserMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      adminFetch(`/api/admin/users/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      void qc.invalidateQueries({ queryKey: ["admin", "sessions"] });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useSessionsQuery(includeRevoked: boolean) {
  return useQuery({
    queryKey: queryKeys.sessions(includeRevoked),
    queryFn: () =>
      adminFetch<{ sessions: SessionDto[] }>(
        `/api/admin/sessions?includeRevoked=${includeRevoked ? "1" : "0"}`,
      ),
    refetchInterval: 10_000,
  });
}

export function useRevokeSessionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      adminFetch(`/api/admin/sessions/${id}/revoke`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "sessions"] });
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useNodesQuery(q: string, country: string) {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (country && country !== "ALL") params.set("country", country);
  return useQuery({
    queryKey: queryKeys.nodes(q, country),
    queryFn: () =>
      adminFetch<{
        nodes: NodeDto[];
        countries: Array<{ countryCode: string; countryName: string }>;
      }>(`/api/admin/nodes?${params.toString()}`),
  });
}

export function useToggleNodeMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      payload:
        | { scope: "node"; id: string; enabled: boolean }
        | { scope: "country"; countryCode: string; enabled: boolean },
    ) =>
      adminFetch("/api/admin/nodes", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "nodes"] });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useSettingsQuery() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: () =>
      adminFetch<{ config: SystemConfigDto }>("/api/admin/settings"),
  });
}

export interface BotConfigDto {
  id: string;
  enabled: boolean;
  hasBotToken: boolean;
  maskedBotToken: string;
  adminTelegramIds: string;
  cardNumber: string;
  cardHolderName: string;
  bankName: string;
  supportUsername: string;
  channelUsername: string;
  publicApiUrl: string;
  androidDownloadUrl: string;
  windowsDownloadUrl: string;
  basePriceToman: number;
  defaultTrafficGb: number;
  referralRewardToman: number;
  minTopupToman: number;
  updatedAt: string;
  pricingMatrix: Array<{
    months: 1 | 3 | 6 | 12;
    discountLabel: string;
    prices: Array<{ maxDevices: 1 | 2 | 4; amountToman: number }>;
  }>;
}

export interface PaymentOrderDto {
  id: string;
  orderCode: string;
  orderType: string;
  months: number;
  maxDevices: number;
  trafficGb: number;
  amountToman: number;
  walletUsedToman: number;
  payableToman: number;
  isRenewal: boolean;
  referralRewardPaid: boolean;
  status: string;
  hasReceiptPhoto: boolean;
  receiptText: string | null;
  reviewedBy: string | null;
  rejectReason: string | null;
  reviewedAt: string | null;
  refundedAt: string | null;
  refundedBy: string | null;
  refundReason: string | null;
  createdAt: string;
  telegramId: string;
  tgUsername: string | null;
  tgFirstName: string | null;
  vpnUsername: string | null;
}

export function useUpdateSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: Partial<SystemConfigDto>) =>
      adminFetch<{ config: SystemConfigDto }>("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
      void qc.invalidateQueries({ queryKey: ["admin", "nodes"] });
    },
  });
}

export function useBotConfigQuery() {
  return useQuery({
    queryKey: queryKeys.bot,
    queryFn: () => adminFetch<{ config: BotConfigDto }>("/api/admin/bot"),
  });
}

export function useUpdateBotConfigMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      adminFetch<{ config: BotConfigDto }>("/api/admin/bot", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.bot });
    },
  });
}

export function usePaymentsQuery(status: string) {
  return useQuery({
    queryKey: queryKeys.payments(status),
    queryFn: () =>
      adminFetch<{
        stats: {
          pendingCount: number;
          approvedCount: number;
          refundedCount: number;
          totalRevenueToman: number;
          totalRefundedToman: number;
        };
        orders: PaymentOrderDto[];
      }>(`/api/admin/payments?status=${encodeURIComponent(status)}`),
    refetchInterval: 15_000,
  });
}

export function useApprovePaymentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      adminFetch<{ orderCode: string; username: string | null }>(
        `/api/admin/payments/${id}/approve`,
        { method: "POST" },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "payments"] });
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useRejectPaymentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { id: string; reason: string }) =>
      adminFetch<{ orderCode: string }>(
        `/api/admin/payments/${payload.id}/reject`,
        {
          method: "POST",
          body: JSON.stringify({ reason: payload.reason }),
        },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "payments"] });
    },
  });
}

export interface ReleaseItemDto {
  platform: "android" | "windows";
  filename: string;
  originalName: string;
  version: string;
  sizeBytes: number;
  sha256: string;
  updatedAt: string;
  downloadPath: string;
  downloadUrl: string;
}

export function useReleasesQuery() {
  return useQuery({
    queryKey: queryKeys.releases,
    queryFn: () =>
      adminFetch<{
        publicApiUrl: string;
        manifest: {
          android: ReleaseItemDto | null;
          windows: ReleaseItemDto | null;
        };
      }>("/api/admin/releases"),
  });
}

export function useUploadReleaseMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      platform: "android" | "windows";
      version: string;
      file: File;
    }) => {
      const formData = new FormData();
      formData.append("platform", payload.platform);
      formData.append("version", payload.version || "latest");
      formData.append("file", payload.file);
      return adminFetch<{ entry: ReleaseItemDto; downloadUrl: string }>(
        "/api/admin/releases/upload",
        {
          method: "POST",
          body: formData,
        },
      );
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.releases });
      void qc.invalidateQueries({ queryKey: queryKeys.bot });
    },
  });
}

export function useDeleteReleaseMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (platform: "android" | "windows") =>
      adminFetch<{ ok: boolean }>(`/api/admin/releases/${platform}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.releases });
      void qc.invalidateQueries({ queryKey: queryKeys.bot });
    },
  });
}
export function useRefundPaymentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      id: string;
      reason?: string;
      creditWallet?: boolean;
      revokeSubscription?: boolean;
    }) =>
      adminFetch<{
        orderCode: string;
        orderType: string;
        refundedAmountToman: number;
        newWalletBalance: number;
        revokedUserId: string | null;
      }>(`/api/admin/payments/${payload.id}/refund`, {
        method: "POST",
        body: JSON.stringify({
          reason: payload.reason,
          creditWallet: payload.creditWallet,
          revokeSubscription: payload.revokeSubscription,
        }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "payments"] });
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      void qc.invalidateQueries({ queryKey: ["admin", "sessions"] });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}
