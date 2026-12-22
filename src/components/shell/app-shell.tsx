"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { isPinAllowedPath } from "@/lib/pos/terminal";
import { PinBlocked } from "./pin-blocked";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bell, ChevronsLeft, MessagesSquare, ChevronsRight, Keyboard, LogOut, Menu, Monitor, Moon, Search, ShieldAlert, Store, Sun, UserRound,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ModuleIcon } from "@/components/kit/icon";
import { ConfirmProvider } from "@/components/kit/confirm";
import { CommandPalette } from "./command-palette";
import { GROUP_LABELS, MODULES, moduleAllowed, type NavModule } from "@/lib/nav";
import { ROLE_LABELS, type RoleCode } from "@/lib/labels";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";

export interface ShellProps {
  user: { name: string; email: string; role: RoleCode };
  permissions: string[];
  outlets: { id: string; name: string }[];
  currentOutletId: string | null;
  notices: { id: string; level: "critical" | "warning" | "info"; title: string; detail?: string; href?: string }[];
  collapsed: boolean;
  unreadMessages: number;
  /** Раздел открыт во фрейме поверх кассы: без меню и шапки. */
  embedded?: boolean;
  /** Вход по PIN на кассе точки: вне шторки кассы кабинет не показывается. */
  pinSession?: boolean;
  twoFactorRecommended: boolean;
  mustChangePassword: boolean;
  children: ReactNode;
}

function visibleModules(perms: Set<string>) {
  return MODULES.filter((m) => moduleAllowed(m, perms) || m.status === "planned");
}

function NavList({ modules, collapsed, pathname, onNavigate, badges = {} }: { modules: NavModule[]; collapsed: boolean; pathname: string; onNavigate?: () => void; badges?: Record<string, number> }) {
  const groups = Object.keys(GROUP_LABELS) as NavModule["group"][];
  return (
    <nav className="flex flex-col gap-4" aria-label="Основная навигация">
      {groups.map((g) => {
        const items = modules.filter((m) => m.group === g);
        if (!items.length) return null;
        return (
          <div key={g} className="flex flex-col gap-0.5">
            {!collapsed && <div className="px-2.5 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground/80 uppercase">{GROUP_LABELS[g]}</div>}
            {items.map((m) => {
              const hasMoreSpecific = items.some((o) => o.href !== m.href && o.href.startsWith(m.href + "/") && (pathname === o.href || pathname.startsWith(o.href + "/")));
              const active = m.href === "/" ? pathname === "/" : !hasMoreSpecific && (pathname === m.href || pathname.startsWith(m.href + "/"));
              const link = (
                <Link
                  key={m.slug}
                  href={m.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    active && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                    m.status === "planned" && "text-muted-foreground",
                    collapsed && "justify-center px-0",
                  )}
                >
                  <ModuleIcon name={m.icon} className={cn("size-4 shrink-0", active ? "text-olive" : "opacity-80")} />
                  {!collapsed && <span className="truncate">{m.title}</span>}
                  {!collapsed && m.status === "planned" && <span className="ml-auto rounded bg-muted px-1 text-[10px] text-muted-foreground">{m.release}</span>}
                  {!!badges[m.slug] && !collapsed && (
                    <span className="num ml-auto rounded-full bg-olive px-1.5 text-[10.5px] leading-[17px] font-semibold text-olive-foreground" aria-label={`Непрочитано: ${badges[m.slug]}`}>{badges[m.slug] > 99 ? "99+" : badges[m.slug]}</span>
                  )}
                  {!!badges[m.slug] && collapsed && <span className="absolute top-1 right-1.5 size-2 rounded-full bg-olive" aria-label={`Непрочитано: ${badges[m.slug]}`} />}
                </Link>
              );
              return collapsed ? (
                <Tooltip key={m.slug}>
                  <TooltipTrigger asChild>{link}</TooltipTrigger>
                  <TooltipContent side="right">{m.title}{m.status === "planned" ? " · запланировано" : ""}</TooltipContent>
                </Tooltip>
              ) : (
                link
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

function Brand({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  return (
    <Link href="/" onClick={() => onNavigate?.()} className={cn("flex h-12 items-center gap-2 px-3", collapsed && "justify-center px-0")}>
      <span className="grid size-7 place-items-center rounded-md bg-primary text-[13px] font-bold text-primary-foreground">л</span>
      {!collapsed && (
        <span className="text-sm font-semibold tracking-tight">
          ладно. <span className="font-normal text-muted-foreground">OS</span>
        </span>
      )}
    </Link>
  );
}

const HOTKEYS: [string, string][] = [
  ["⌘K / Ctrl K", "Поиск и команды"],
  ["/", "Поиск"],
  ["[", "Свернуть / развернуть меню"],
  ["g h", "Главная"],
  ["g o", "Открытие бизнеса"],
  ["g f", "Финансы"],
  ["g i", "Инвестиции"],
  ["g m", "Мессенджер"],
  ["g t", "Задачи"],
  ["g z", "Мой заработок"],
  ["g p", "Производство"],
  ["g w", "Склад"],
  ["g a", "Ассортимент"],
  ["g k", "Касса"],
  ["g s", "Поставщики"],
  ["g ,", "Настройки"],
  ["?", "Горячие клавиши"],
];

/**
 * Один SSE-поток на вкладку: счётчик непрочитанных в меню и события для страницы мессенджера
 * (window-событие "hos:chat"). При обрыве EventSource переподключается сам, плюс опрос раз в минуту.
 */
function useMessengerStream(enabled: boolean, initial: number) {
  const [unread, setUnread] = useState(initial);
  const [prevInitial, setPrevInitial] = useState(initial);
  if (initial !== prevInitial) {
    setPrevInitial(initial);
    setUnread(initial);
  }
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        try { setUnread((await api<{ total: number }>("GET", "/messenger/unread")).total); } catch { /* повторим */ }
      }, 300);
    };
    const es = new EventSource("/api/v1/messenger/stream");
    es.addEventListener("chat", (e) => {
      try { window.dispatchEvent(new CustomEvent("hos:chat", { detail: JSON.parse((e as MessageEvent).data) })); } catch { /* пропуск */ }
      refresh();
    });
    es.addEventListener("revoked", () => {
      es.close();
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- полная перезагрузка после отзыва доступа
      window.location.href = "/login";
    });
    const poll = setInterval(refresh, 60_000);
    return () => { es.close(); clearInterval(poll); if (timer) clearTimeout(timer); };
  }, [enabled]);
  return unread;
}

export function AppShell(props: ShellProps) {
  const { user, permissions, outlets, currentOutletId, notices, children } = props;
  const pathname = usePathname();
  const router = useRouter();
  const perms = new Set(permissions);
  const modules = visibleModules(perms);
  const [collapsed, setCollapsed] = useState(props.collapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const { theme, setTheme } = useTheme();
  const seq = useRef<{ key: string; t: number } | null>(null);
  const unread = useMessengerStream(perms.has("messenger.use"), props.unreadMessages);
  const badges = { messenger: unread };

  const toggleCollapsed = useCallback(() => {
    setCollapsed((c) => {
      document.cookie = `hos_sidebar=${c ? "0" : "1"}; path=/; max-age=31536000; samesite=lax`;
      return !c;
    });
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      const typing = target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") { e.preventDefault(); setPaletteOpen(true); return; }
      if (e.key === "[") { toggleCollapsed(); return; }
      if (e.key === "?") { setHelpOpen(true); return; }
      const now = Date.now();
      if (seq.current?.key === "g" && now - seq.current.t < 1000) {
        const target = MODULES.find((m) => m.hotkey === `g ${e.key}`);
        seq.current = null;
        if (target && moduleAllowed(target, perms)) router.push(target.href);
        return;
      }
      if (e.key === "g") seq.current = { key: "g", t: now };
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toggleCollapsed, router, permissions.join(",")]);

  function selectOutlet(id: string) {
    document.cookie = `hos_outlet=${id === "all" ? "" : id}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  }

  async function logout() {
    await api("POST", "/auth/logout").catch(() => undefined);
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- полная перезагрузка сбрасывает клиентское состояние после смены сессии
    window.location.href = "/login";
  }

  const currentOutlet = outlets.find((o) => o.id === currentOutletId);

  // Страховка на клиенте: кассир по PIN, оказавшийся в кабинете не во фрейме кассы, возвращается в кассу.
  useEffect(() => {
    if (props.pinSession && window.self === window.top) window.location.replace("/pos");
  }, [props.pinSession]);

  if (props.embedded) {
    return (
      <ConfirmProvider>
        <main className="min-h-dvh w-full min-w-0 overflow-x-clip bg-background px-3 py-4 sm:px-5">{props.pinSession && !isPinAllowedPath(pathname) ? <PinBlocked /> : children}</main>
      </ConfirmProvider>
    );
  }
  const critical = notices.filter((n) => n.level === "critical").length;

  return (
    <ConfirmProvider>
      <div className="flex min-h-dvh bg-background">
        <aside
          className={cn(
            "sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-sidebar transition-[width] duration-200 ease-out md:flex",
            collapsed ? "w-[56px]" : "w-[232px]",
          )}
        >
          <Brand collapsed={collapsed} />
          <div className="flex-1 overflow-y-auto px-2 py-2">
            <NavList modules={modules} collapsed={collapsed} pathname={pathname} badges={badges} />
          </div>
          <div className="border-t p-2">
            <Button variant="ghost" size="sm" className={cn("w-full justify-start gap-2 text-muted-foreground", collapsed && "justify-center")} onClick={toggleCollapsed} aria-label={collapsed ? "Развернуть меню" : "Свернуть меню"}>
              {collapsed ? <ChevronsRight /> : <><ChevronsLeft /> Свернуть</>}
            </Button>
          </div>
        </aside>

        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="left" className="w-[264px] bg-sidebar p-0">
            <SheetTitle className="sr-only">Меню</SheetTitle>
            <Brand collapsed={false} onNavigate={() => setMobileOpen(false)} />
            <div className="overflow-y-auto px-2 pb-6">
              <NavList modules={modules} collapsed={false} pathname={pathname} badges={badges} onNavigate={() => setMobileOpen(false)} />
            </div>
          </SheetContent>
        </Sheet>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/70 sm:px-4">
            <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={() => setMobileOpen(true)} aria-label="Открыть меню">
              <Menu />
            </Button>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border bg-card px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted sm:max-w-sm"
            >
              <Search className="size-3.5 shrink-0" />
              <span className="truncate">Поиск по системе…</span>
              <kbd className="ml-auto hidden rounded border bg-muted px-1.5 font-mono text-[10px] sm:inline">⌘K</kbd>
            </button>
            <div className="ml-auto flex items-center gap-1">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="max-w-[200px] gap-1.5" aria-label="Торговая точка">
                    <Store className="size-3.5" />
                    <span className="hidden truncate sm:inline">{currentOutlet?.name ?? "Все точки"}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuLabel>Торговая точка</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={currentOutletId ?? "all"} onValueChange={selectOutlet}>
                    <DropdownMenuRadioItem value="all">Все точки</DropdownMenuRadioItem>
                    {outlets.map((o) => (
                      <DropdownMenuRadioItem key={o.id} value={o.id}>{o.name}</DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>

              {perms.has("messenger.use") && (
                <Button variant="ghost" size="icon-sm" className="relative" asChild>
                  <Link href="/messenger" aria-label={unread ? `Мессенджер: непрочитано ${unread}` : "Мессенджер"}>
                    <MessagesSquare />
                    {unread > 0 && <span className="num absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-olive px-1 text-center text-[9.5px] leading-4 font-semibold text-olive-foreground">{unread > 99 ? "99+" : unread}</span>}
                  </Link>
                </Button>
              )}

              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="icon-sm" className="relative" aria-label={`Уведомления: ${notices.length}`}>
                    <Bell />
                    {notices.length > 0 && (
                      <span className={cn("absolute top-1 right-1 size-2 rounded-full", critical ? "bg-destructive" : "bg-olive")} />
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80 p-0">
                  <div className="border-b px-3 py-2 text-sm font-medium">Уведомления</div>
                  {notices.length === 0 ? (
                    <div className="px-3 py-6 text-center text-xs text-muted-foreground">Нет новых уведомлений</div>
                  ) : (
                    <ul className="max-h-80 overflow-y-auto py-1">
                      {notices.map((n) => (
                        <li key={n.id}>
                          <Link href={n.href ?? "#"} className="flex gap-2 px-3 py-2 text-sm hover:bg-muted">
                            <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", n.level === "critical" ? "bg-destructive" : n.level === "warning" ? "bg-warning" : "bg-olive")} />
                            <span className="min-w-0">
                              <span className="block font-medium">{n.title}</span>
                              {n.detail && <span className="block truncate text-xs text-muted-foreground">{n.detail}</span>}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </PopoverContent>
              </Popover>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="gap-2 pl-1.5" aria-label="Профиль">
                    <span className="grid size-6 place-items-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">
                      {user.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="hidden max-w-[140px] truncate text-[13px] lg:inline">{user.name}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuLabel className="font-normal">
                    <div className="truncate text-sm font-medium">{user.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{user.email} · {ROLE_LABELS[user.role]}</div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild><Link href="/settings"><UserRound /> Профиль и безопасность</Link></DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setHelpOpen(true)}><Keyboard /> Горячие клавиши</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs text-muted-foreground">Тема</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={setTheme}>
                    <DropdownMenuRadioItem value="light"><Sun /> Светлая</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="dark"><Moon /> Тёмная</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="system"><Monitor /> Как в системе</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={logout}><LogOut /> Выйти</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          {(props.twoFactorRecommended || props.mustChangePassword) && (
            <div className="flex flex-wrap items-start gap-x-2 gap-y-1 border-b bg-warning-soft px-3 py-2 text-xs sm:items-center sm:px-4">
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-warning sm:mt-0" />
              <span className="min-w-0 flex-1 break-words">
                {props.mustChangePassword ? "Смените временный пароль. " : ""}
                {props.twoFactorRecommended ? "У вас доступ к финансовым данным — включите двухфакторную аутентификацию." : ""}
              </span>
              <Link href="/settings" className="shrink-0 font-medium underline underline-offset-2">Настроить</Link>
            </div>
          )}

          <main className="mx-auto w-full min-w-0 max-w-[1400px] flex-1 overflow-x-clip px-3 py-5 sm:px-6 sm:py-6 animate-in fade-in-0 duration-200">{children}</main>
        </div>
      </div>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} modules={modules} />

      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Горячие клавиши</DialogTitle></DialogHeader>
          <ul className="grid gap-1.5 text-sm">
            {HOTKEYS.map(([k, d]) => (
              <li key={k} className="flex items-center justify-between">
                <span className="text-muted-foreground">{d}</span>
                <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">{k}</kbd>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </ConfirmProvider>
  );
}
