"use client";

import { useState, useSyncExternalStore } from "react";
import { Check, ChevronDown, Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  NAVIGATOR_OPTIONS,
  NAVIGATOR_STORAGE_KEY,
  isNavigatorId,
  navigatorLabel,
  navigatorRouteUrl,
  type NavigatorId,
} from "@/lib/delivery/nav-link";

type Point = { lat: number; lng: number };

const CHANGE_EVENT = "ladno-courier-navigator";
const noopSubscribe = () => () => {};

function readSaved(): NavigatorId | null {
  try {
    const v = window.localStorage.getItem(NAVIGATOR_STORAGE_KEY);
    return isNavigatorId(v) ? v : null;
  } catch {
    return null;
  }
}

function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(CHANGE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(CHANGE_EVENT, cb);
  };
}

function save(id: NavigatorId | null) {
  try {
    if (id) window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, id);
    else window.localStorage.removeItem(NAVIGATOR_STORAGE_KEY);
  } catch {
    /* приватный режим: выбор просто не запомнится */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * Кнопка «Построить маршрут» в карточке доставки курьера.
 * Первый раз открывает выбор навигатора, дальше сразу открывает выбранный; «Сменить» возвращает выбор.
 */
export function RouteLauncher({ dest, origin, label }: { dest: Point; origin?: Point | null; label?: string | null }) {
  const saved = useSyncExternalStore(subscribe, readSaved, () => null);
  const [open, setOpen] = useState(false);
  const mobile = useSyncExternalStore(noopSubscribe, isMobileDevice, () => false);

  const href = (id: NavigatorId) => navigatorRouteUrl(id, dest, { origin, mobile, label });
  const external = (id: NavigatorId) => (NAVIGATOR_OPTIONS.find((o) => o.id === id)?.appScheme || (id === "dgis" && mobile) ? undefined : "_blank");

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="route-launcher">
      {saved ? (
        <>
          <Button size="sm" asChild>
            <a href={href(saved)} target={external(saved)} rel="noreferrer" data-testid="route-open-saved">
              <Navigation className="size-4" /> Построить маршрут
            </a>
          </Button>
          <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="route-change">
            {navigatorLabel(saved)} <ChevronDown className="size-4" /> Сменить
          </Button>
        </>
      ) : (
        <Button size="sm" onClick={() => setOpen(true)} data-testid="route-choose">
          <Navigation className="size-4" /> Построить маршрут
        </Button>
      )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="mx-auto w-full rounded-t-2xl sm:max-w-md" data-testid="route-sheet">
          <SheetHeader className="pb-0">
            <SheetTitle>Построить маршрут</SheetTitle>
            <SheetDescription>
              {label ? `До адреса: ${label}. ` : ""}Выберите навигатор — маршрут построится от вашего текущего положения. Выбор запомнится на этом устройстве.
            </SheetDescription>
          </SheetHeader>
          <ul className="grid gap-2 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {NAVIGATOR_OPTIONS.map((o) => (
              <li key={o.id}>
                <a
                  href={href(o.id)}
                  target={external(o.id)}
                  rel="noreferrer"
                  data-testid={`route-option-${o.id}`}
                  onClick={() => {
                    save(o.id);
                    setOpen(false);
                  }}
                  className="flex min-h-12 items-center justify-between gap-3 rounded-xl border bg-card px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{o.label}</span>
                    <span className="block text-xs text-muted-foreground">{o.hint}</span>
                  </span>
                  {saved === o.id && <Check className="size-4 shrink-0 text-olive" aria-label="Выбрано" />}
                </a>
              </li>
            ))}
            {saved && (
              <li>
                <Button variant="ghost" size="sm" className="w-full" onClick={() => save(null)} data-testid="route-forget">
                  Спрашивать навигатор каждый раз
                </Button>
              </li>
            )}
          </ul>
        </SheetContent>
      </Sheet>
    </div>
  );
}
