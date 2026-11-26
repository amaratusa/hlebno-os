"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Check, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { formatDate } from "@/lib/dates";
import { formatQty, ITEM_KIND_LABELS } from "@/lib/labels";

interface Line { id: string; itemId: string; expectedMilli: number; actualMilli: number | null; item: { name: string; unit: string; kind: keyof typeof ITEM_KIND_LABELS } }
interface St { id: string; date: string; status: "DRAFT" | "POSTED"; comment: string | null; warehouse: { name: string }; lines: Line[] }

const toStr = (m: number | null) => (m === null ? "" : String(m / 1000).replace(".", ","));
function parse(s: string): number | null | "bad" {
  if (s.trim() === "") return null;
  const n = Number(s.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : "bad";
}

export function StocktakeView({ st, canEdit }: { st: St; canEdit: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const draft = st.status === "DRAFT" && canEdit;
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(st.lines.map((l) => [l.itemId, toStr(l.actualMilli)])));
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const visible = useMemo(() => st.lines.filter((l) => l.item.name.toLowerCase().includes(q.toLowerCase())), [st.lines, q]);
  const counted = st.lines.filter((l) => vals[l.itemId]?.trim()).length;

  async function save(silent = false) {
    const lines = [];
    for (const l of st.lines) {
      const v = parse(vals[l.itemId] ?? "");
      if (v === "bad") { toast.error(`Некорректное количество: ${l.item.name}`); return false; }
      lines.push({ itemId: l.itemId, actualMilli: v });
    }
    setBusy(true);
    try { await api("PATCH", `/stocktakes/${st.id}`, { lines }); if (!silent) toast.success("Подсчёт сохранён"); return true; }
    catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); return false; }
    finally { setBusy(false); }
  }

  return (
    <>
      <Link href="/warehouse/stocktakes" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Инвентаризации</Link>
      <PageHeader
        title={`Инвентаризация ${formatDate(st.date)}`}
        description={`${st.warehouse.name}${st.comment ? ` · ${st.comment}` : ""}. Пустое поле — позиция не пересчитывалась и не корректируется.`}
        eyebrow={<Pill tone={st.status === "POSTED" ? "olive" : "warning"}>{st.status === "POSTED" ? "Проведена" : "Черновик"}</Pill>}
        actions={draft && (
          <>
            <Button size="sm" variant="outline" onClick={async () => {
              if (!(await confirm({ title: "Удалить черновик?", confirmLabel: "Удалить", destructive: true }))) return;
              await api("DELETE", `/stocktakes/${st.id}`); router.push("/warehouse/stocktakes");
            }}><Trash2 /> Удалить</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => save()}><Save /> Сохранить</Button>
            <Button size="sm" disabled={busy} onClick={async () => {
              if (!(await confirm({ title: "Провести инвентаризацию?", description: `Пересчитано позиций: ${counted} из ${st.lines.length}. Расхождения станут корректировками остатков. Отменить проведение нельзя.`, confirmLabel: "Провести" }))) return;
              if (!(await save(true))) return;
              try { const r = await api<{ adjustments: number }>("POST", `/stocktakes/${st.id}/post`); toast.success(`Проведено, корректировок: ${r.adjustments}`); router.refresh(); }
              catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
            }}><Check /> Провести</Button>
          </>
        )}
      />
      <Section>
        <div className="border-b p-3"><Input className="h-8 max-w-xs" placeholder="Поиск позиции" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground"><tr className="border-b">
              <th className="px-3 py-2 text-left font-medium">Позиция</th>
              <th className="px-3 py-2 text-right font-medium">Учёт</th>
              <th className="px-3 py-2 text-right font-medium">Факт</th>
              <th className="px-3 py-2 text-right font-medium">Разница</th>
            </tr></thead>
            <tbody>
              {visible.map((l) => {
                const v = parse(vals[l.itemId] ?? "");
                const diff = typeof v === "number" ? v - l.expectedMilli : null;
                return (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="px-3 py-1.5"><div>{l.item.name}</div><div className="text-xs text-muted-foreground">{ITEM_KIND_LABELS[l.item.kind]}</div></td>
                    <td className="num px-3 py-1.5 text-right">{formatQty(l.expectedMilli, l.item.unit)}</td>
                    <td className="px-3 py-1.5 text-right">
                      {draft ? (
                        <Input className="num ml-auto h-8 w-24 text-right" inputMode="decimal" aria-label={`Факт: ${l.item.name}`} value={vals[l.itemId] ?? ""} onChange={(e) => setVals((s) => ({ ...s, [l.itemId]: e.target.value }))} />
                      ) : <span className="num">{l.actualMilli === null ? "—" : formatQty(l.actualMilli, l.item.unit)}</span>}
                    </td>
                    <td className="num px-3 py-1.5 text-right">
                      {diff === null || diff === 0 ? <span className="text-muted-foreground">{diff === 0 ? "0" : "—"}</span> : <span className={diff < 0 ? "text-destructive" : "text-olive"}>{diff > 0 ? "+" : "−"}{formatQty(Math.abs(diff))}</span>}
                    </td>
                  </tr>
                );
              })}
              {visible.length === 0 && <tr><td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">Нет позиций</td></tr>}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
