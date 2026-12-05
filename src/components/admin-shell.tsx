"use client";

import {
  ActivityIcon,
  BookOpenIcon,
  BotIcon,
  CreditCardIcon,
  GlobeIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  MenuIcon,
  SettingsIcon,
  ShieldIcon,
  UsersIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import React, { useState } from "react";
import { toast } from "sonner";
import { useLanguage } from "@/components/language-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  useAdminLogoutMutation,
  useSettingsQuery,
} from "@/hooks/use-admin-queries";

interface AdminShellProps {
  adminUsername: string;
  children: React.ReactNode;
}

export function AdminShell({ adminUsername, children }: AdminShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, setLocale, t } = useLanguage();
  const [mobileOpen, setMobileOpen] = useState(false);

  const settingsQuery = useSettingsQuery();
  const logoutMut = useAdminLogoutMutation();

  const dataPlaneMode = settingsQuery.data?.config.dataPlaneMode ?? "relay";

  const navItems = [
    { href: "/admin", label: t.nav.overview, icon: LayoutDashboardIcon },
    { href: "/admin/master", label: t.nav.master, icon: KeyRoundIcon },
    { href: "/admin/users", label: t.nav.users, icon: UsersIcon },
    { href: "/admin/payments", label: t.nav.payments, icon: CreditCardIcon },
    { href: "/admin/bot", label: t.nav.bot, icon: BotIcon },
    { href: "/admin/sessions", label: t.nav.sessions, icon: ActivityIcon },
    { href: "/admin/nodes", label: t.nav.nodes, icon: GlobeIcon },
    { href: "/admin/settings", label: t.nav.settings, icon: SettingsIcon },
    { href: "/docs", label: t.nav.docs, icon: BookOpenIcon },
  ];

  const handleLogout = async () => {
    try {
      await logoutMut.mutateAsync();
      router.replace("/login");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Logout failed");
    }
  };

  const renderNavContent = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex items-center gap-3 px-2 py-1">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow">
          <ShieldIcon className="size-5" />
        </div>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-bold">{t.brand}</span>
          <span className="truncate text-xs text-muted-foreground">
            {t.brandSub}
          </span>
        </div>
      </div>

      <Separator />

      <nav className="flex flex-1 flex-col gap-1">
        {navItems.map((item) => {
          const active =
            item.href === "/admin"
              ? pathname === "/admin"
              : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Button
              key={item.href}
              variant={active ? "secondary" : "ghost"}
              className="justify-start"
              asChild
              onClick={onNavigate}
            >
              <Link href={item.href}>
                <Icon data-icon="inline-start" />
                <span className="truncate">{item.label}</span>
              </Link>
            </Button>
          );
        })}
      </nav>

      <Separator />

      <div className="flex flex-col gap-3 px-1">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate font-medium">{adminUsername}</span>
          <Badge variant={dataPlaneMode === "relay" ? "default" : "secondary"}>
            {dataPlaneMode === "relay" ? t.common.relayMode : t.common.directMode}
          </Badge>
        </div>

        <Button
          variant="outline"
          size="sm"
          disabled={logoutMut.isPending}
          onClick={() => void handleLogout()}
        >
          {logoutMut.isPending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <LogOutIcon data-icon="inline-start" />
          )}
          {t.nav.logout}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="hidden w-64 shrink-0 border-e border-border bg-card/70 lg:block">
        <div className="sticky top-0 h-screen">{renderNavContent()}</div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-border bg-background/90 px-4 backdrop-blur lg:px-6">
          <div className="flex items-center gap-2">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button variant="outline" size="icon" className="lg:hidden">
                  <MenuIcon />
                  <span className="sr-only">Menu</span>
                </Button>
              </SheetTrigger>
              <SheetContent side={locale === "fa" ? "right" : "left"} className="w-72 p-0">
                <SheetHeader className="sr-only">
                  <SheetTitle>{t.brand}</SheetTitle>
                </SheetHeader>
                {renderNavContent(() => setMobileOpen(false))}
              </SheetContent>
            </Sheet>

            <span className="text-sm font-semibold lg:hidden">{t.brand}</span>
          </div>

          <div className="flex items-center gap-3">
            <Badge
              variant={dataPlaneMode === "relay" ? "default" : "secondary"}
              className="hidden sm:inline-flex"
            >
              {dataPlaneMode === "relay" ? t.common.relayMode : t.common.directMode}
            </Badge>

            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              spacing={0}
              value={locale}
              onValueChange={(val) => {
                if (val === "fa" || val === "en") {
                  setLocale(val);
                }
              }}
            >
              <ToggleGroupItem value="fa">FA</ToggleGroupItem>
              <ToggleGroupItem value="en">EN</ToggleGroupItem>
            </ToggleGroup>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 p-4 lg:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
