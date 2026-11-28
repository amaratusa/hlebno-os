"use client";

import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatRub } from "@/lib/money";
import { defaultSelection, effectiveMin, selectedOptions, unitPriceWith, validateSelection } from "@/lib/pos/modifiers";
import { cn } from "@/lib/utils";
import { modGroupsOf, type PosProduct } from "../lib";

/**
 * Выбор модификаторов (молоко, сироп, добавки): крупные кнопки, значения по умолчанию уже выбраны,
 * обязательные группы нельзя пропустить. Снизу всегда видна итоговая цена и кнопка.
 */
export function ModifierSheet({ product, initial, confirmLabel, onClose, onConfirm }: {
  product: PosProduct | null; initial?: string[]; confirmLabel: string; onClose: () => void; onConfirm: (modIds: string[]) => void;
}) {
  if (!product) return null;
  return <Picker key={product.id + (initial ?? []).join(",")} product={product} initial={initial} confirmLabel={confirmLabel} onClose={onClose} onConfirm={onConfirm} />;
}

function Picker({ product, initial, confirmLabel, onClose, onConfirm }: { product: PosProduct; initial?: string[]; confirmLabel: string; onClose: () => void; onConfirm: (modIds: string[]) => void }) {
  const groups = useMemo(() => modGroupsOf(product), [product]);
  const [ids, setIds] = useState<string[]>(() => initial ?? defaultSelection(groups));
  const error = validateSelection(groups, ids);
  const price = unitPriceWith(product.priceKop, selectedOptions(groups, ids));

  function toggle(groupId: string, optId: string) {
    const g = groups.find((x) => x.id === groupId)!;
    const inGroup = g.options.map((o) => o.id);
    setIds((cur) => {
      if (cur.includes(optId)) return effectiveMin(g) >= 1 && g.maxSelect === 1 ? cur : cur.filter((x) => x !== optId);
      if (g.maxSelect === 1) return [...cur.filter((x) => !inGroup.includes(x)), optId];
      if (cur.filter((x) => inGroup.includes(x)).length >= g.maxSelect) return cur;
      return [...cur, optId];
    });
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="mx-auto flex max-h-[92dvh] w-full flex-col gap-0 rounded-t-2xl p-0 sm:max-w-xl" data-testid="modifier-sheet">
        <SheetHeader className="border-b py-3 pr-14">
          <SheetTitle className="truncate text-base">{product.name}</SheetTitle>
          <SheetDescription>{formatRub(product.priceKop)} · выберите добавки</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 [-webkit-overflow-scrolling:touch]">
          {groups.map((g) => {
            const n = g.options.filter((o) => ids.includes(o.id)).length;
            const min = effectiveMin(g);
            return (
              <section key={g.id} aria-label={g.name}>
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold">{g.name}</h3>
                  <span className={cn("text-xs", min > 0 && n < min ? "text-destructive" : "text-muted-foreground")}>
                    {min > 0 ? (g.maxSelect === 1 ? "обязательно, один" : `обязательно, от ${min} до ${g.maxSelect}`) : g.maxSelect === 1 ? "по желанию, один" : `по желанию, до ${g.maxSelect}`}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {g.options.map((o) => {
                    const on = ids.includes(o.id);
                    const full = !on && g.maxSelect > 1 && n >= g.maxSelect;
                    return (
                      <button
                        key={o.id} type="button" aria-pressed={on} disabled={full} onClick={() => toggle(g.id, o.id)}
                        className={cn("relative flex min-h-14 min-w-0 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors active:scale-[0.97] disabled:opacity-40",
                          on ? "border-olive bg-olive/10 ring-1 ring-olive" : "bg-card hover:bg-muted/50")}
                      >
                        <span className="line-clamp-2 pr-5 text-sm leading-tight font-medium">{o.name}</span>
                        <span className="num text-xs text-muted-foreground">{o.priceDeltaKop ? `+${formatRub(o.priceDeltaKop)}` : "без доплаты"}</span>
                        {on && <Check className="absolute top-2 right-2 size-4 text-olive" aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        <div className="border-t p-3">
          {error && <p className="mb-2 text-center text-xs text-destructive" role="alert">{error}</p>}
          <Button className="h-14 w-full justify-between rounded-xl bg-olive px-4 text-base text-olive-foreground hover:bg-olive/90" disabled={!!error} onClick={() => onConfirm(ids)}>
            <span>{confirmLabel}</span><span className="num text-lg font-semibold">{formatRub(price)}</span>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
