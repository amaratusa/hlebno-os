"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Banknote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { humanizeApiError } from "@/lib/validation-messages";

/** Наложенный платёж ещё не подтверждён полностью: без этого сервер не даст отметить «Доставлено» (cash_not_collected / cash_short). */
export function cashPending(d: { carrier?: string | null; status: string; cashToCollectKop?: number | null; cashCollectedKop?: number | null; cashCollectedAt?: string | null } | null | undefined): boolean {
  if (!d || d.carrier === "AGGREGATOR" || d.status === "DELIVERED" || d.status === "CANCELLED") return false;
  const due = Number(d.cashToCollectKop ?? 0);
  if (due <= 0) return false;
  return !d.cashCollectedAt || d.cashCollectedKop == null || Number(d.cashCollectedKop) < due;
}

/**
 * Руководитель подтверждает приём наличных по наложенному платежу (POST /deliveries/:id/cash { collectedKop }):
 * он принимает деньги у курьера. Подтверждение обязательно для всех путей в «Доставлено» (PR #21, XLEB-20).
 */
export function CashConfirm({ deliveryId, dueKop, collectedKop, onDone, compact }: { deliveryId: string; dueKop: number; collectedKop?: number | null; onDone: () => void; compact?: boolean }) {
  const [value, setValue] = useState(() => (dueKop / 100).toString().replace(".", ","));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kop = Math.round(Number(value.replace(/\s/g, "").replace(",", ".")) * 100);
  const invalid = !value.trim() || !Number.isFinite(kop) || kop < 0;
  const submit = async () => {
    if (invalid) { setError("Введите полученную сумму в рублях, например 1500"); return; }
    setBusy(true); setError(null);
    try {
      await api("POST", `/deliveries/${deliveryId}/cash`, { collectedKop: kop });
      toast.success(kop < dueKop ? `Принято ${formatRub(kop)} из ${formatRub(dueKop)} — доставку пока нельзя закрыть` : "Наличные приняты");
      onDone();
    } catch (e) { setError(humanizeApiError(e, "Не удалось подтвердить приём наличных")); }
    finally { setBusy(false); }
  };
  return (
    <div className={compact ? "grid gap-2" : "mt-3 grid gap-2 rounded-xl border border-dashed p-3"}>
      <div className="text-sm">
        <b>Наложенный платёж: {formatRub(dueKop)}</b>
        <div className="text-xs text-muted-foreground">
          {collectedKop != null ? `Подтверждено ${formatRub(collectedKop)} — меньше суммы. ` : "Приём наличных ещё не подтверждён. "}
          Без подтверждения полной суммы доставку нельзя отметить «Доставлено».
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">Получено, ₽
          <Input className="mt-1 w-40" inputMode="decimal" value={value} aria-invalid={!!error} onChange={(e) => { setValue(e.target.value); setError(null); }} />
        </label>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void submit()}><Banknote className="size-4" /> Принял наличные</Button>
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </div>
  );
}
