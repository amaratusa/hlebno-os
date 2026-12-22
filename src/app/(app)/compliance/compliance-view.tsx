"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  CheckCheck,
  CheckCircle2,
  PackagePlus,
  QrCode,
  ScanBarcode,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { PageHeader, Section, Metric, Pill, EmptyState } from "@/components/kit/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { getComplianceDashboard } from "@/server/ops/compliance";

type ComplianceData = Awaited<ReturnType<typeof getComplianceDashboard>>;

const CATEGORY_LABELS: Record<string, string> = {
  DAIRY: "Молочная продукция",
  WATER: "Бутилированная вода",
  DRINKS: "Напитки / соки",
  OTHER: "Прочее",
};

export function ComplianceView({ initial }: { initial: ComplianceData }) {
  const [data, setData] = useState<ComplianceData>(initial);
  const [tab, setTab] = useState<"mercury" | "znak">("mercury");
  const [busyId, setBusyId] = useState<string | null>(null);

  // DataMatrix scanner/input form
  const [rawCode, setRawCode] = useState("");
  const [productName, setProductName] = useState("");
  const [category, setCategory] = useState<"DAIRY" | "WATER" | "DRINKS" | "OTHER">("DAIRY");
  const [scanning, setScanning] = useState(false);

  async function reload() {
    const res = await fetch("/api/ops/compliance");
    if (res.ok) setData(await res.json());
  }

  async function vsdAction(action: "extinguish" | "reject" | "extinguish_all" | "simulate", id?: string) {
    setBusyId(id ?? action);
    try {
      const res = await fetch("/api/ops/compliance/vsd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Ошибка операции");
      if (action === "extinguish") toast.success("ВСД успешно погашен");
      if (action === "reject") toast.info("ВСД отклонён");
      if (action === "extinguish_all") toast.success(`Погашено входящих ВСД: ${j.updated}`);
      if (action === "simulate") toast.success(`Поступил новый ВСД ${j.uuid} (Мок / Эмулятор ВетИС)`);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReceiveDataMatrix(e: React.FormEvent) {
    e.preventDefault();
    setScanning(true);
    try {
      const res = await fetch("/api/ops/compliance/znak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "receive", rawCode, productName, category }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Ошибка проверки кода");
      toast.success(`Код DataMatrix (GTIN ${j.gtin}) принят на склад`);
      setRawCode("");
      setProductName("");
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setScanning(false);
    }
  }

  async function handleRetireCode(id: string, reason: "SOLD" | "WRITTEN_OFF") {
    setBusyId(id);
    try {
      const res = await fetch("/api/ops/compliance/znak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retire", id, reason }),
      });
      if (!res.ok) throw new Error("Не удалось вывести код из оборота");
      toast.success(reason === "SOLD" ? "Код выбыл (продажа / использование)" : "Код списан");
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Госистема контроля · ВетИС и ГИС МТ"
        title="Маркировка и ВСД"
        description="Гашение входящих электронных ВСД в «Меркурии» и учёт/выбытие кодов DataMatrix «Честный ЗНАК»."
      />

      {/* Метрики */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric
          label="ВСД ожидают гашения"
          value={data.stats.vsdPending}
          tone={data.stats.vsdPending > 0 ? "warning" : "olive"}
          hint="ФГИС «Меркурий»"
        />
        <Metric label="ВСД погашено" value={data.stats.vsdExtinguished} tone="olive" hint="Подтверждено в системе" />
        <Metric label="Коды ЧЗ на складе" value={data.stats.znakInStock} hint="Готовы к выбытию" />
        <Metric label="Выбыло на кассе / в цеху" value={data.stats.znakSold} tone="olive" hint="Честный ЗНАК (DataMatrix)" />
      </div>

      {/* Вкладки */}
      <div className="-mx-3 flex flex-nowrap gap-1 overflow-x-auto border-b px-3 sm:mx-0 sm:px-0">
        <button
          type="button"
          onClick={() => setTab("mercury")}
          className={cn(
            "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors",
            tab === "mercury" ? "border-olive font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          <ShieldCheck className="size-4" />
          Меркурий (ВСД)
          {data.stats.vsdPending > 0 && <Pill tone="warning">{data.stats.vsdPending}</Pill>}
        </button>
        <button
          type="button"
          onClick={() => setTab("znak")}
          className={cn(
            "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors",
            tab === "znak" ? "border-olive font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          <QrCode className="size-4" />
          Честный ЗНАК (DataMatrix)
        </button>
      </div>

      {/* ВКЛАДКА 1: МЕРКУРИЙ (ВСД) */}
      {tab === "mercury" && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">ФГИС «Меркурий» (ВетИС.API)</span>
              {data.vetisMode === "live" ? (
                <Pill tone="olive">Боевой режим ВетИС</Pill>
              ) : (
                <Pill tone="warning">Мок / Эмулятор ВетИС</Pill>
              )}
              <span className="text-xs text-muted-foreground">
                {data.vetisMode === "live" ? "Подключён боевой ключ ВетИС." : "До подключения VETIS_API_KEY работает безопасная песочница."}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void vsdAction("simulate")} disabled={busyId !== null}>
                <PackagePlus className="mr-1.5 size-4" />
                Симулировать новую поставку (Мок)
              </Button>
              <Button
                size="sm"
                onClick={() => void vsdAction("extinguish_all")}
                disabled={busyId !== null || data.stats.vsdPending === 0}
              >
                <CheckCheck className="mr-1.5 size-4" />
                Погасить все входящие ({data.stats.vsdPending})
              </Button>
            </div>
          </div>

          <Section title="Входящие электронные ВСД от поставщиков">
            {data.vsds.length === 0 ? (
              <EmptyState icon={<ShieldCheck />} title="Входящих ВСД нет" description="Нажмите «Симулировать новую поставку (Мок)» для проверки." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2.5 font-medium">Номер ВСД</th>
                      <th className="px-4 py-2.5 font-medium">Поставщик</th>
                      <th className="px-4 py-2.5 font-medium">Продукция и объём</th>
                      <th className="px-4 py-2.5 font-medium">Срок годности</th>
                      <th className="px-4 py-2.5 font-medium">Статус</th>
                      <th className="px-4 py-2.5 text-right font-medium">Действия</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.vsds.map((v) => (
                      <tr key={v.id} className="hover:bg-muted/20">
                        <td className="num whitespace-nowrap px-4 py-2.5 text-xs font-medium">{v.uuid}</td>
                        <td className="px-4 py-2.5">
                          <div className="font-medium">{v.supplierName}</div>
                          {v.supplierInn && <div className="num text-xs text-muted-foreground">ИНН {v.supplierInn}</div>}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-medium">{v.productName}</div>
                          <div className="text-xs text-muted-foreground">
                            {v.volume}{v.batchCode ? ` · партия ${v.batchCode}` : ""}
                          </div>
                        </td>
                        <td className="num whitespace-nowrap px-4 py-2.5 text-xs">{v.expiryDate || "—"}</td>
                        <td className="px-4 py-2.5">
                          {v.status === "PENDING" && <Pill tone="warning">Ожидает гашения</Pill>}
                          {v.status === "EXTINGUISHED" && (
                            <div>
                              <Pill tone="olive">Погашен</Pill>
                              {v.extinguishedByName && (
                                <div className="mt-0.5 text-[11px] text-muted-foreground">{v.extinguishedByName}</div>
                              )}
                            </div>
                          )}
                          {v.status === "REJECTED" && <Pill tone="danger">Отклонён</Pill>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right">
                          {v.status === "PENDING" ? (
                            <div className="flex justify-end gap-1.5">
                              <Button size="sm" onClick={() => void vsdAction("extinguish", v.id)} disabled={busyId === v.id}>
                                <CheckCircle2 className="mr-1 size-3.5" />
                                Погасить ВСД
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => void vsdAction("reject", v.id)} disabled={busyId === v.id}>
                                <XCircle className="size-3.5" />
                              </Button>
                            </div>
                          ) : (
                            <span className="num text-xs text-muted-foreground">
                              {v.extinguishedAt ? new Date(v.extinguishedAt).toLocaleDateString("ru-RU") : "—"}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}

      {/* ВКЛАДКА 2: ЧЕСТНЫЙ ЗНАК (DATAMATRIX) */}
      {tab === "znak" && (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">ГИС МТ «Честный ЗНАК» (ЦРПТ)</span>
              {data.crptMode === "live" ? (
                <Pill tone="olive">Боевой режим ЦРПТ</Pill>
              ) : (
                <Pill tone="warning">Мок / Песочница ЦРПТ</Pill>
              )}
              <span className="text-xs text-muted-foreground">
                {data.crptMode === "live"
                  ? "Подключён боевой токен CRPT_API_TOKEN."
                  : "До подключения CRPT_API_TOKEN проверка и выбытие работают в песочнице. На кассе /pos также доступен быстрый скан DataMatrix."}
              </span>
            </div>
          </div>

          <Section title="Приёмка и проверка кода DataMatrix (GS1)" description="Отсканируйте 2D-сканером или вставьте код формата 01<GTIN14>21<Serial>." padded>
            <form onSubmit={handleReceiveDataMatrix} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="lg:col-span-2">
                <Label>Код DataMatrix (GS1)</Label>
                <Input
                  required
                  value={rawCode}
                  onChange={(e) => setRawCode(e.target.value)}
                  placeholder="0104607004891011218XyZ3kP993dGVz"
                  className="mt-1 font-mono text-xs"
                />
              </div>
              <div>
                <Label>Товар</Label>
                <Input
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="Молоко 3,2% 1 л"
                  className="mt-1"
                />
              </div>
              <div>
                <Label>Группа маркировки</Label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as "DAIRY" | "WATER" | "DRINKS" | "OTHER")}
                  className="mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="DAIRY">Молочная продукция</option>
                  <option value="WATER">Бутилированная вода</option>
                  <option value="DRINKS">Напитки / соки</option>
                  <option value="OTHER">Прочее</option>
                </select>
              </div>
              <div className="flex items-end">
                <Button type="submit" className="w-full" disabled={scanning}>
                  <ScanBarcode className="mr-1.5 size-4" />
                  {scanning ? "Проверка…" : "Принять код"}
                </Button>
              </div>
            </form>
          </Section>

          <Section title="Реестр маркированных позиций (DataMatrix)">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">Товар и группа</th>
                    <th className="px-4 py-2.5 font-medium">GTIN / Серийный номер</th>
                    <th className="px-4 py-2.5 font-medium">Статус</th>
                    <th className="px-4 py-2.5 text-right font-medium">Выбытие</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.codes.map((c) => (
                    <tr key={c.id} className="hover:bg-muted/20">
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{c.productName}</div>
                        <div className="text-xs text-muted-foreground">{CATEGORY_LABELS[c.category] ?? c.category}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-mono text-xs font-medium">{c.gtin}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">SN: {c.serial}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        {c.status === "IN_STOCK" && <Pill tone="info">На складе</Pill>}
                        {c.status === "SOLD" && <Pill tone="olive">Выбыл на кассе</Pill>}
                        {c.status === "WRITTEN_OFF" && <Pill tone="danger">Списан</Pill>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        {c.status === "IN_STOCK" ? (
                          <div className="flex justify-end gap-1.5">
                            <Button size="sm" variant="outline" onClick={() => void handleRetireCode(c.id, "SOLD")} disabled={busyId === c.id}>
                              Выбытие (продажа)
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => void handleRetireCode(c.id, "WRITTEN_OFF")} disabled={busyId === c.id} title="Списать">
                              <Trash2 className="size-3.5 text-destructive" />
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">{c.retiredReason ?? "—"}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </div>
      )}
    </div>
  );
}
