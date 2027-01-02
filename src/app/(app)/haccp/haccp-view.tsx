"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  HeartPulse,
  Plus,
  Printer,
  Thermometer,
} from "lucide-react";
import { PageHeader, Section, Metric, Pill, Progress, EmptyState } from "@/components/kit/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { getHaccpDashboard, ChecklistRunItem } from "@/server/ops/haccp";

type HaccpData = Awaited<ReturnType<typeof getHaccpDashboard>>;
type TabKey = "temps" | "health" | "checklists";

export function HaccpView({ initial }: { initial: HaccpData }) {
  const [data, setData] = useState<HaccpData>(initial);
  const [tab, setTab] = useState<TabKey>("temps");
  const [from, setFrom] = useState(initial.period.from);
  const [to, setTo] = useState(initial.period.to);
  const [printOpen, setPrintOpen] = useState(false);

  // Quick temp log form
  const [tempForm, setTempForm] = useState({
    equipmentId: initial.equipment[0]?.id ?? "",
    date: initial.today,
    period: "MORNING" as "MORNING" | "EVENING",
    tempC: "",
    comment: "",
  });
  const [savingTemp, setSavingTemp] = useState(false);

  // Add equipment dialog
  const [eqOpen, setEqOpen] = useState(false);
  const [eqForm, setEqForm] = useState({ name: "", kind: "FRIDGE", minTempC: "2", maxTempC: "6" });

  // Health log form
  const [healthForm, setHealthForm] = useState({
    employeeId: initial.employees[0]?.id ?? "",
    date: initial.today,
    status: "ADMITTED" as "ADMITTED" | "SUSPENDED",
    noSymptoms: true,
    noSkinIssues: true,
    signedBy: initial.currentUserName,
    comment: "",
  });
  const [savingHealth, setSavingHealth] = useState(false);

  // Active checklist runner
  const [selectedTplId, setSelectedTplId] = useState(initial.templates[0]?.id ?? "");
  const [checkItems, setCheckItems] = useState<ChecklistRunItem[]>(() =>
    (initial.templates[0]?.items ?? []).map((it) => ({ id: it.id, text: it.text, done: false, photoUrl: null })),
  );
  const [savingChecklist, setSavingChecklist] = useState(false);

  async function reload(next?: { from?: string; to?: string }) {
    const sp = new URLSearchParams({ from: next?.from ?? from, to: next?.to ?? to });
    const res = await fetch(`/api/ops/haccp?${sp.toString()}`);
    if (res.ok) setData(await res.json());
  }

  function switchTemplate(tplId: string) {
    setSelectedTplId(tplId);
    const tpl = data.templates.find((t) => t.id === tplId);
    setCheckItems((tpl?.items ?? []).map((it) => ({ id: it.id, text: it.text, done: false, photoUrl: null })));
  }

  async function handleSaveTemp(e: React.FormEvent) {
    e.preventDefault();
    setSavingTemp(true);
    try {
      const res = await fetch("/api/ops/haccp/temps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...tempForm, tempC: Number(tempForm.tempC.replace(",", ".")) }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Ошибка записи");
      if (j.isAlert) {
        toast.warning("Замер записан: ВНИМАНИЕ — отклонение от нормы!");
      } else {
        toast.success("Замер температуры записан (в норме)");
      }
      setTempForm((f) => ({ ...f, tempC: "", comment: "" }));
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setSavingTemp(false);
    }
  }

  async function handleAddEquipment() {
    try {
      const res = await fetch("/api/ops/haccp/equipment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...eqForm,
          minTempC: Number(eqForm.minTempC.replace(",", ".")),
          maxTempC: Number(eqForm.maxTempC.replace(",", ".")),
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Ошибка");
      toast.success("Оборудование добавлено");
      setEqOpen(false);
      setEqForm({ name: "", kind: "FRIDGE", minTempC: "2", maxTempC: "6" });
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка");
    }
  }

  async function handleSaveHealth(e: React.FormEvent) {
    e.preventDefault();
    setSavingHealth(true);
    try {
      const res = await fetch("/api/ops/haccp/health", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(healthForm),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Ошибка");
      toast.success(j.status === "ADMITTED" ? "Сотрудник допущен к смене" : "Запись сохранена: сотрудник отстранён");
      setHealthForm((f) => ({ ...f, comment: "" }));
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setSavingHealth(false);
    }
  }

  function handlePhotoUpload(idx: number, file: File | null) {
    if (!file) return;
    if (file.size > 150_000) {
      // Compress via canvas if large
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement("canvas");
          const scale = Math.min(1, 640 / Math.max(img.width, img.height));
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx2d = canvas.getContext("2d");
          ctx2d?.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.7);
          setCheckItems((prev) => prev.map((it, i) => (i === idx ? { ...it, photoUrl: dataUrl, done: true } : it)));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCheckItems((prev) => prev.map((it, i) => (i === idx ? { ...it, photoUrl: String(reader.result), done: true } : it)));
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveChecklist() {
    if (!selectedTplId) return;
    setSavingChecklist(true);
    try {
      const res = await fetch("/api/ops/haccp/checklists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateId: selectedTplId, date: data.today, items: checkItems }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Ошибка");
      toast.success(`Чек-лист сохранён: выполнено ${j.completedCount} из ${j.totalCount}`);
      switchTemplate(selectedTplId);
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setSavingChecklist(false);
    }
  }

  const doneCount = checkItems.filter((i) => i.done).length;
  const pct = checkItems.length ? Math.round((doneCount / checkItems.length) * 100) : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Производство и безопасность · СанПиН"
        title="ХАССП и чек-листы точки"
        description="Температурный контроль холодильников и витрин, гигиенический журнал здоровья сотрудников и чек-листы смен."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); void reload({ from: e.target.value }); }} className="h-8 w-[135px] text-xs" />
            <span className="text-xs text-muted-foreground">—</span>
            <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); void reload({ to: e.target.value }); }} className="h-8 w-[135px] text-xs" />
            <Button variant="outline" size="sm" onClick={() => setPrintOpen(true)}>
              <Printer className="mr-1.5 size-4" />
              Печать для Роспотребнадзора
            </Button>
          </div>
        }
      />

      {/* Метрики */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Оборудование на контроле" value={data.stats.equipmentCount} hint={`Замеров сегодня: ${data.stats.todayTempsCount}`} />
        <Metric
          label="Отклонения за период"
          value={data.stats.alertsCount}
          tone={data.stats.alertsCount > 0 ? "danger" : "olive"}
          hint={data.stats.alertsCount > 0 ? "Требует проверки режима" : "Все показатели в норме"}
        />
        <Metric label="Журнал здоровья сегодня" value={data.stats.todayHealthCount} hint="Сотрудников осмотрено" tone="olive" />
        <Metric label="Чек-листы сегодня" value={data.stats.todayRunsCount} hint="Открытие / закрытие смены" />
      </div>

      {/* Вкладки */}
      <div className="-mx-3 flex flex-nowrap gap-1 overflow-x-auto border-b px-3 sm:mx-0 sm:px-0">
        {(
          [
            { key: "temps", label: "Температуры", icon: Thermometer },
            { key: "health", label: "Журнал здоровья", icon: HeartPulse },
            { key: "checklists", label: "Чек-листы смены", icon: ClipboardCheck },
          ] as const
        ).map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(
              "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors",
              tab === key ? "border-olive font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </div>

      {/* ВКЛАДКА 1: ТЕМПЕРАТУРЫ */}
      {tab === "temps" && (
        <div className="space-y-5">
          {/* Карточки оборудования */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {data.equipment.map((eq) => (
              <div
                key={eq.id}
                className={cn(
                  "rounded-xl border bg-card p-4",
                  eq.latestAlert && "border-destructive/60 bg-danger-soft/30",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-medium leading-snug">{eq.name}</div>
                  {eq.latestTempC === null ? (
                    <Pill tone="neutral">Нет замера</Pill>
                  ) : eq.latestAlert ? (
                    <Pill tone="danger">Отклонение</Pill>
                  ) : (
                    <Pill tone="olive">В норме</Pill>
                  )}
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className={cn("num text-2xl font-semibold", eq.latestAlert && "text-destructive")}>
                    {eq.latestTempC !== null ? `${eq.latestTempC > 0 ? "+" : ""}${eq.latestTempC} °C` : "—"}
                  </span>
                  <span className="num text-xs text-muted-foreground">
                    норма {eq.minTempC}…{eq.maxTempC} °C
                  </span>
                </div>
                {eq.latestDate && (
                  <div className="mt-1.5 text-xs text-muted-foreground">
                    Последний: {eq.latestDate} ({eq.latestPeriod === "MORNING" ? "утро" : "вечер"})
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Быстрая форма замера */}
          <Section
            title="Быстрая запись замера температуры"
            description="Отклонения от диапазона оборудования автоматически подсвечиваются красным алертом."
            actions={
              <Button variant="outline" size="sm" onClick={() => setEqOpen(true)}>
                <Plus className="mr-1.5 size-3.5" />
                Оборудование
              </Button>
            }
            padded
          >
            <form onSubmit={handleSaveTemp} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <div className="lg:col-span-2">
                <Label>Оборудование</Label>
                <select
                  value={tempForm.equipmentId}
                  onChange={(e) => setTempForm({ ...tempForm, equipmentId: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  {data.equipment.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.name} ({eq.minTempC}…{eq.maxTempC} °C)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>Смена замера</Label>
                <select
                  value={tempForm.period}
                  onChange={(e) => setTempForm({ ...tempForm, period: e.target.value as "MORNING" | "EVENING" })}
                  className="mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="MORNING">Утро (открытие)</option>
                  <option value="EVENING">Вечер (закрытие)</option>
                </select>
              </div>
              <div>
                <Label>Температура, °C</Label>
                <Input
                  type="number"
                  step="0.1"
                  required
                  value={tempForm.tempC}
                  onChange={(e) => setTempForm({ ...tempForm, tempC: e.target.value })}
                  placeholder="+4.0"
                  className="mt-1"
                />
              </div>
              <div>
                <Label>Комментарий</Label>
                <Input
                  value={tempForm.comment}
                  onChange={(e) => setTempForm({ ...tempForm, comment: e.target.value })}
                  placeholder="Опционально"
                  className="mt-1"
                />
              </div>
              <div className="flex items-end">
                <Button type="submit" className="w-full" disabled={savingTemp}>
                  {savingTemp ? "Сохранение…" : "Записать замер"}
                </Button>
              </div>
            </form>
          </Section>

          {/* История замеров */}
          <Section title="История замеров температуры">
            {data.tempLogs.length === 0 ? (
              <EmptyState icon={<Thermometer />} title="Замеров за выбранный период нет" description="Запишите утренний или вечерний замер в форме выше." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2.5 font-medium">Дата</th>
                      <th className="px-4 py-2.5 font-medium">Смена</th>
                      <th className="px-4 py-2.5 font-medium">Оборудование</th>
                      <th className="px-4 py-2.5 font-medium">Норма</th>
                      <th className="px-4 py-2.5 font-medium">Замер</th>
                      <th className="px-4 py-2.5 font-medium">Статус</th>
                      <th className="px-4 py-2.5 font-medium">Записал</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.tempLogs.map((l) => (
                      <tr key={l.id} className={l.isAlert ? "bg-danger-soft/30" : undefined}>
                        <td className="num whitespace-nowrap px-4 py-2.5 text-xs">{l.date}</td>
                        <td className="px-4 py-2.5 text-xs">{l.period === "MORNING" ? "Утро" : "Вечер"}</td>
                        <td className="px-4 py-2.5 font-medium">{l.equipmentName}</td>
                        <td className="num px-4 py-2.5 text-xs text-muted-foreground">{l.minTempC}…{l.maxTempC} °C</td>
                        <td className={cn("num px-4 py-2.5 font-semibold", l.isAlert && "text-destructive")}>
                          {l.tempC > 0 ? `+${l.tempC}` : l.tempC} °C
                        </td>
                        <td className="px-4 py-2.5">
                          {l.isAlert ? (
                            <Pill tone="danger"><AlertTriangle className="size-3" />Отклонение</Pill>
                          ) : (
                            <Pill tone="olive">В норме</Pill>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-muted-foreground">{l.recordedByName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}

      {/* ВКЛАДКА 2: ЖУРНАЛ ЗДОРОВЬЯ */}
      {tab === "health" && (
        <div className="space-y-5">
          <Section title="Ежедневный гигиенический журнал сотрудников" description="Отметка допуска персонала смены (Прил. №1 к СанПиН)." padded>
            <form onSubmit={handleSaveHealth} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <div className="lg:col-span-2">
                <Label>Сотрудник смены</Label>
                <select
                  value={healthForm.employeeId}
                  onChange={(e) => setHealthForm({ ...healthForm, employeeId: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  {data.employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName}{emp.position ? ` — ${emp.position}` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>Статус допуска</Label>
                <select
                  value={healthForm.status}
                  onChange={(e) => setHealthForm({ ...healthForm, status: e.target.value as "ADMITTED" | "SUSPENDED" })}
                  className="mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="ADMITTED">Допущен к работе</option>
                  <option value="SUSPENDED">Отстранён</option>
                </select>
              </div>
              <div>
                <Label>Ответственный (подпись)</Label>
                <Input
                  value={healthForm.signedBy}
                  onChange={(e) => setHealthForm({ ...healthForm, signedBy: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div className="flex flex-col justify-center gap-1.5 pt-4 text-xs">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={healthForm.noSymptoms} onChange={(e) => setHealthForm({ ...healthForm, noSymptoms: e.target.checked })} />
                  Нет симптомов ОРВИ/ЖКТ
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={healthForm.noSkinIssues} onChange={(e) => setHealthForm({ ...healthForm, noSkinIssues: e.target.checked })} />
                  Нет гнойничковых заболеваний
                </label>
              </div>
              <div className="flex items-end">
                <Button type="submit" className="w-full" disabled={savingHealth}>
                  {savingHealth ? "Сохранение…" : "Записать осмотр"}
                </Button>
              </div>
            </form>
          </Section>

          <Section title="Записи журнала здоровья">
            {data.healthLogs.length === 0 ? (
              <EmptyState icon={<HeartPulse />} title="Записей журнала здоровья нет" description="Отметьте допуск сотрудников смены выше." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2.5 font-medium">Дата</th>
                      <th className="px-4 py-2.5 font-medium">Сотрудник</th>
                      <th className="px-4 py-2.5 font-medium">ОРВИ / ЖКТ</th>
                      <th className="px-4 py-2.5 font-medium">Кожные покровы</th>
                      <th className="px-4 py-2.5 font-medium">Решение</th>
                      <th className="px-4 py-2.5 font-medium">Подпись ответственного</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.healthLogs.map((h) => (
                      <tr key={h.id}>
                        <td className="num whitespace-nowrap px-4 py-2.5 text-xs">{h.date}</td>
                        <td className="px-4 py-2.5 font-medium">{h.employeeName}</td>
                        <td className="px-4 py-2.5 text-xs">{h.noSymptoms ? "Здоров" : "Есть симптомы"}</td>
                        <td className="px-4 py-2.5 text-xs">{h.noSkinIssues ? "Чистые" : "Есть поражения"}</td>
                        <td className="px-4 py-2.5">
                          {h.status === "ADMITTED" ? <Pill tone="olive">Допущен</Pill> : <Pill tone="danger">Отстранён</Pill>}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-muted-foreground">{h.signedBy}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}

      {/* ВКЛАДКА 3: ЧЕК-ЛИСТЫ СМЕНЫ */}
      {tab === "checklists" && (
        <div className="space-y-5">
          <Section
            title="Прохождение чек-листа смены"
            description="Выберите шаблон («Открытие смены» или «Закрытие смены»), отметьте пункты и приложите фото-подтверждения."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {data.templates.map((tpl) => (
                  <Button
                    key={tpl.id}
                    size="sm"
                    variant={selectedTplId === tpl.id ? "default" : "outline"}
                    onClick={() => switchTemplate(tpl.id)}
                  >
                    {tpl.title}
                  </Button>
                ))}
              </div>
            }
            padded
          >
            <div className="mb-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">Прогресс выполнения</span>
                <span className="num text-muted-foreground">
                  {doneCount} из {checkItems.length} ({pct}%)
                </span>
              </div>
              <Progress value={pct} tone={pct === 100 ? "olive" : "warning"} />
            </div>

            <div className="divide-y rounded-lg border">
              {checkItems.map((it, idx) => (
                <div key={it.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      checked={it.done}
                      onChange={(e) =>
                        setCheckItems((prev) => prev.map((x, i) => (i === idx ? { ...x, done: e.target.checked } : x)))
                      }
                      className="mt-0.5 size-4"
                    />
                    <span className={it.done ? "line-through text-muted-foreground" : ""}>{it.text}</span>
                  </label>
                  <div className="flex items-center gap-2">
                    {it.photoUrl && (
                      <Pill tone="olive">
                        <CheckCircle2 className="size-3" />
                        Фото прикреплено
                      </Pill>
                    )}
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-xs hover:bg-muted">
                      <Camera className="size-3.5" />
                      {it.photoUrl ? "Заменить фото" : "Фото"}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handlePhotoUpload(idx, e.target.files?.[0] ?? null)}
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex justify-end">
              <Button onClick={handleSaveChecklist} disabled={savingChecklist || checkItems.length === 0}>
                {savingChecklist ? "Сохранение…" : "Завершить и сохранить чек-лист"}
              </Button>
            </div>
          </Section>

          <Section title="Журнал завершённых проверок">
            {data.runs.length === 0 ? (
              <EmptyState icon={<ClipboardCheck />} title="Завершённых чек-листов нет" description="Пройдите чек-лист открытия или закрытия смены выше." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2.5 font-medium">Дата</th>
                      <th className="px-4 py-2.5 font-medium">Чек-лист</th>
                      <th className="px-4 py-2.5 font-medium">Выполнение</th>
                      <th className="px-4 py-2.5 font-medium">Фото</th>
                      <th className="px-4 py-2.5 font-medium">Ответственный</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.runs.map((r) => {
                      const photos = r.items.filter((i) => !!i.photoUrl).length;
                      return (
                        <tr key={r.id}>
                          <td className="num whitespace-nowrap px-4 py-2.5 text-xs">{r.date}</td>
                          <td className="px-4 py-2.5 font-medium">{r.title}</td>
                          <td className="px-4 py-2.5">
                            <Pill tone={r.completedCount === r.totalCount ? "olive" : "warning"}>
                              {r.completedCount} / {r.totalCount}
                            </Pill>
                          </td>
                          <td className="px-4 py-2.5 text-xs text-muted-foreground">{photos > 0 ? `${photos} фото` : "—"}</td>
                          <td className="px-4 py-2.5 text-xs text-muted-foreground">{r.completedByName}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}

      {/* Диалог добавления оборудования */}
      <Dialog open={eqOpen} onOpenChange={setEqOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Добавить холодильное / тепловое оборудование</DialogTitle>
            <DialogDescription>Укажите допустимый диапазон температур — при выходе за границы система покажет алерт.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div>
              <Label>Название</Label>
              <Input value={eqForm.name} onChange={(e) => setEqForm({ ...eqForm, name: e.target.value })} placeholder="Холодильник №2 (напитки)" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Мин. норма, °C</Label>
                <Input type="number" step="0.5" value={eqForm.minTempC} onChange={(e) => setEqForm({ ...eqForm, minTempC: e.target.value })} />
              </div>
              <div>
                <Label>Макс. норма, °C</Label>
                <Input type="number" step="0.5" value={eqForm.maxTempC} onChange={(e) => setEqForm({ ...eqForm, maxTempC: e.target.value })} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEqOpen(false)}>Отмена</Button>
            <Button onClick={handleAddEquipment}>Добавить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Диалог печати для Роспотребнадзора */}
      <Dialog open={printOpen} onOpenChange={setPrintOpen}>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Печатная форма журналов ХАССП для Роспотребнадзора</DialogTitle>
            <DialogDescription>
              Период: {data.period.from} — {data.period.to}. Нажмите «Печать / Сохранить PDF» для вывода чистой таблицы.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-xs">
            <div>
              <h3 className="mb-1.5 font-semibold">1. Журнал учёта температурного режима холодильного оборудования</h3>
              <table className="w-full border-collapse border text-left">
                <thead>
                  <tr className="bg-muted/50">
                    <th className="border p-1.5">Дата</th>
                    <th className="border p-1.5">Утро/Вечер</th>
                    <th className="border p-1.5">Оборудование</th>
                    <th className="border p-1.5">Факт °C</th>
                    <th className="border p-1.5">Норма °C</th>
                    <th className="border p-1.5">Ответственный</th>
                  </tr>
                </thead>
                <tbody>
                  {data.tempLogs.slice(0, 30).map((l) => (
                    <tr key={l.id}>
                      <td className="border p-1.5">{l.date}</td>
                      <td className="border p-1.5">{l.period === "MORNING" ? "Утро" : "Вечер"}</td>
                      <td className="border p-1.5">{l.equipmentName}</td>
                      <td className="border p-1.5 font-medium">{l.tempC} °C {l.isAlert ? "(ОТКЛ.)" : ""}</td>
                      <td className="border p-1.5">{l.minTempC}…{l.maxTempC}</td>
                      <td className="border p-1.5">{l.recordedByName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h3 className="mb-1.5 font-semibold">2. Гигиенический журнал (сотрудники)</h3>
              <table className="w-full border-collapse border text-left">
                <thead>
                  <tr className="bg-muted/50">
                    <th className="border p-1.5">Дата</th>
                    <th className="border p-1.5">ФИО сотрудника</th>
                    <th className="border p-1.5">ОРВИ / ЖКТ</th>
                    <th className="border p-1.5">Кожа</th>
                    <th className="border p-1.5">Допуск</th>
                    <th className="border p-1.5">Подпись</th>
                  </tr>
                </thead>
                <tbody>
                  {data.healthLogs.slice(0, 30).map((h) => (
                    <tr key={h.id}>
                      <td className="border p-1.5">{h.date}</td>
                      <td className="border p-1.5">{h.employeeName}</td>
                      <td className="border p-1.5">{h.noSymptoms ? "Нет" : "Да"}</td>
                      <td className="border p-1.5">{h.noSkinIssues ? "Чисто" : "Нарушение"}</td>
                      <td className="border p-1.5">{h.status === "ADMITTED" ? "Допущен" : "Отстранён"}</td>
                      <td className="border p-1.5">{h.signedBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPrintOpen(false)}>Закрыть</Button>
            <Button onClick={() => window.print()}>
              <Printer className="mr-1.5 size-4" />
              Печать / Сохранить PDF
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
