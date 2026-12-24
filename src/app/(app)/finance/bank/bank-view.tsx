"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  Building2,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  Search,
  ArrowDownLeft,
  ArrowUpRight,
} from "lucide-react";
import { PageHeader, Section, Metric, Pill, EmptyState } from "@/components/kit/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { formatRub } from "@/lib/money";
import type { getBankDashboard } from "@/server/ops/bank";

type BankData = Awaited<ReturnType<typeof getBankDashboard>>;

export function BankView({ initial }: { initial: BankData }) {
  const [data, setData] = useState<BankData>(initial);
  const [from, setFrom] = useState(initial.period.from);
  const [to, setTo] = useState(initial.period.to);
  const [kind, setKind] = useState<string>("ALL");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Settings modal
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cfg, setCfg] = useState(initial.config);
  const [savingCfg, setSavingCfg] = useState(false);

  // Draft modal
  const [draftOpen, setDraftOpen] = useState(false);
  const [draftForm, setDraftForm] = useState({
    supplierId: "",
    recipientName: "",
    recipientInn: "",
    recipientAccount: "",
    recipientBik: "",
    amountRub: "",
    purpose: "",
  });
  const [savingDraft, setSavingDraft] = useState(false);

  async function reload(next?: { from?: string; to?: string; kind?: string; q?: string }) {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      sp.set("from", next?.from ?? from);
      sp.set("to", next?.to ?? to);
      const k = next?.kind ?? kind;
      if (k !== "ALL") sp.set("kind", k);
      const query = next?.q ?? q;
      if (query.trim()) sp.set("q", query.trim());
      const res = await fetch(`/api/ops/bank?${sp.toString()}`);
      if (!res.ok) throw new Error("Не удалось загрузить выписку");
      setData(await res.json());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }

  async function handleSync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/ops/bank/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: data.config.linkedAccountId || undefined }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Ошибка синхронизации");
      toast.success(`Синхронизация (${j.mode === "live" ? "СберБизнес API" : "Мок / Песочница"}): загружено ${j.created}, без дублей ${j.skipped}`);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка синхронизации");
    } finally {
      setSyncing(false);
    }
  }

  async function handleCategoryChange(txId: string, categoryId: string) {
    try {
      const res = await fetch(`/api/ops/bank/transactions/${txId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryId }),
      });
      if (!res.ok) throw new Error("Не удалось сменить статью");
      toast.success("Статья обновлена");
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка");
    }
  }

  async function handleSaveConfig() {
    setSavingCfg(true);
    try {
      const res = await fetch("/api/ops/bank", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cfg),
      });
      if (!res.ok) throw new Error("Не удалось сохранить реквизиты");
      toast.success("Реквизиты расчётного счёта сохранены");
      setSettingsOpen(false);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setSavingCfg(false);
    }
  }

  function pickSupplier(supplierId: string) {
    const s = data.suppliers.find((x) => x.id === supplierId);
    setDraftForm((f) => ({
      ...f,
      supplierId,
      recipientName: s ? s.name : f.recipientName,
      recipientInn: s?.inn ?? f.recipientInn,
      purpose: s && !f.purpose ? `Оплата по счёту поставщику ${s.name}, без НДС` : f.purpose,
    }));
  }

  async function handleCreateDraft() {
    setSavingDraft(true);
    try {
      const res = await fetch("/api/ops/bank/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...draftForm,
          accountId: data.config.linkedAccountId || undefined,
          amountRub: Number(draftForm.amountRub.replace(",", ".")),
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Не удалось создать черновик");
      toast.success("Черновик платёжки создан");
      setDraftOpen(false);
      setDraftForm({ supplierId: "", recipientName: "", recipientInn: "", recipientAccount: "", recipientBik: "", amountRub: "", purpose: "" });
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleSendDraft(id: string) {
    try {
      const res = await fetch(`/api/ops/bank/drafts/${id}/send`, { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Не удалось отправить платёжку");
      toast.success(j.status === "SENT" ? "Платёжка отправлена в СберБизнес" : "Платёжка отправлена в СберБизнес (Мок / Песочница)");
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка");
    }
  }

  const exportQuery = new URLSearchParams({ from, to }).toString();

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Финансы · Интеграция с банком"
        title="Сбербанк и выгрузка бухгалтеру"
        description="Банковская выписка, авто-разметка статей, черновики платёжек поставщикам и выгрузка для 1С / Excel."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
              <Settings2 className="mr-1.5 size-4" />
              Реквизиты и API
            </Button>
            <Button size="sm" onClick={handleSync} disabled={syncing}>
              <RefreshCw className={`mr-1.5 size-4 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Синхронизация…" : "Синхронизировать выписку"}
            </Button>
          </div>
        }
      />

      {/* Статус подключения СберБизнеса */}
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-olive-soft text-olive">
            <Landmark className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">{data.config.bankName}</span>
              {data.mode === "live" ? (
                <Pill tone="olive">СберБизнес API · Боевой режим</Pill>
              ) : (
                <Pill tone="warning">Мок / Песочница</Pill>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Р/с <span className="num font-medium text-foreground">{data.config.accountNumber}</span> · БИК <span className="num">{data.config.bik}</span> · ИНН <span className="num">{data.config.inn}</span>
              {data.config.lastSyncedAt ? ` · Обновлено ${new Date(data.config.lastSyncedAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} MSK` : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/ops/bank/export/1c?${exportQuery}`} download="1c_to_kl.txt">
              <FileText className="mr-1.5 size-4" />
              Выгрузка 1С (1c_to_kl.txt)
            </a>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/ops/bank/export/csv?${exportQuery}`} download="sberbank_statement.csv">
              <FileSpreadsheet className="mr-1.5 size-4" />
              Выгрузка CSV (Excel)
            </a>
          </Button>
        </div>
      </div>

      {/* Карточки счетов */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {data.accounts.map((acc) => (
          <div key={acc.id} className="rounded-xl border bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-muted-foreground">{acc.name}</span>
              <Pill tone={acc.type === "BANK" ? "olive" : "neutral"}>{acc.type === "BANK" ? "Расчётный" : "Счёт"}</Pill>
            </div>
            <div className="num mt-2 text-lg font-semibold">{formatRub(acc.balanceKop)}</div>
            <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
              <span className="text-olive">+{formatRub(acc.incomePeriodKop)}</span>
              <span className="text-destructive">−{formatRub(acc.expensePeriodKop)}</span>
            </div>
          </div>
        ))}
        <Metric label="Поступления за период" value={formatRub(data.totals.incomeKop)} tone="olive" hint={`${from} — ${to}`} />
        <Metric label="Списания за период" value={formatRub(data.totals.expenseKop)} tone="danger" hint={`Операций: ${data.transactions.length}`} />
      </div>

      {/* Лента банковской выписки */}
      <Section
        title="Банковская выписка"
        description="Авто-разметка категорий (эквайринг, поставщики, аренда, ФОТ, налоги) с возможностью ручной смены."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); void reload({ from: e.target.value }); }} className="h-8 w-[135px] text-xs" />
            <span className="text-xs text-muted-foreground">—</span>
            <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); void reload({ to: e.target.value }); }} className="h-8 w-[135px] text-xs" />
            <select
              value={kind}
              onChange={(e) => { setKind(e.target.value); void reload({ kind: e.target.value }); }}
              className="h-8 rounded-md border bg-background px-2 text-xs"
            >
              <option value="ALL">Все операции</option>
              <option value="INCOME">Только приход</option>
              <option value="EXPENSE">Только расход</option>
            </select>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-2 size-3.5 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void reload(); }}
                placeholder="Поиск контрагента…"
                className="h-8 w-44 pl-7 text-xs"
              />
            </div>
          </div>
        }
      >
        {data.transactions.length === 0 ? (
          <EmptyState
            icon={<Building2 />}
            title="Операций за выбранный период нет"
            description="Нажмите «Синхронизировать выписку», чтобы загрузить операции из СберБизнеса (в песочнице подтянутся реалистичные демо-операции)."
            action={<Button size="sm" onClick={handleSync}>Синхронизировать выписку</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Дата</th>
                  <th className="px-4 py-2.5 font-medium">Контрагент и назначение</th>
                  <th className="px-4 py-2.5 font-medium">Категория</th>
                  <th className="px-4 py-2.5 text-right font-medium">Сумма</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.transactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-muted/20">
                    <td className="num whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">{tx.date}</td>
                    <td className="max-w-md px-4 py-2.5">
                      <div className="flex items-center gap-1.5 font-medium">
                        {tx.kind === "INCOME" ? (
                          <ArrowDownLeft className="size-3.5 shrink-0 text-olive" />
                        ) : (
                          <ArrowUpRight className="size-3.5 shrink-0 text-destructive" />
                        )}
                        <span className="truncate">{tx.counterparty || "Без контрагента"}</span>
                      </div>
                      <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{tx.description}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Статья операции"
                          value={tx.categoryId ?? ""}
                          onChange={(e) => void handleCategoryChange(tx.id, e.target.value)}
                          className="h-7 rounded-md border bg-background px-2 text-xs"
                        >
                          <option value="">{tx.categoryName} (авто)</option>
                          {data.categories
                            .filter((c) => c.kind === tx.kind)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    </td>
                    <td className={`num whitespace-nowrap px-4 py-2.5 text-right font-medium ${tx.kind === "INCOME" ? "text-olive" : "text-foreground"}`}>
                      {tx.kind === "INCOME" ? "+" : "−"}
                      {formatRub(tx.amountKop)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {loading && <div className="px-4 py-2 text-xs text-muted-foreground">Обновление…</div>}
      </Section>

      {/* Черновики платёжек поставщикам */}
      <Section
        title="Черновики платёжек поставщикам"
        description="Подготовка платёжных поручений для отправки в СберБизнес."
        actions={
          <Button size="sm" onClick={() => setDraftOpen(true)}>
            <Plus className="mr-1.5 size-4" />
            Новая платёжка
          </Button>
        }
      >
        {data.drafts.length === 0 ? (
          <EmptyState
            icon={<Send />}
            title="Черновиков платёжек пока нет"
            description="Создайте платёжку поставщику — её можно отправить на подпись в СберБизнес."
            action={<Button size="sm" variant="outline" onClick={() => setDraftOpen(true)}>Создать черновик</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Получатель</th>
                  <th className="px-4 py-2.5 font-medium">Назначение</th>
                  <th className="px-4 py-2.5 text-right font-medium">Сумма</th>
                  <th className="px-4 py-2.5 font-medium">Статус</th>
                  <th className="px-4 py-2.5 text-right font-medium">Действие</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.drafts.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{d.recipientName}</div>
                      {d.recipientInn && <div className="num text-xs text-muted-foreground">ИНН {d.recipientInn}</div>}
                    </td>
                    <td className="max-w-md px-4 py-2.5 text-xs text-muted-foreground">{d.purpose}</td>
                    <td className="num whitespace-nowrap px-4 py-2.5 text-right font-medium">{formatRub(d.amountKop)}</td>
                    <td className="px-4 py-2.5">
                      {d.status === "DRAFT" && <Pill tone="neutral">Черновик</Pill>}
                      {d.status === "SENT_MOCK" && <Pill tone="warning">Отправлено в СберБизнес (Мок)</Pill>}
                      {d.status === "SENT" && <Pill tone="olive">Отправлено в СберБизнес</Pill>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {d.status === "DRAFT" ? (
                        <Button size="sm" variant="outline" onClick={() => void handleSendDraft(d.id)}>
                          <Send className="mr-1.5 size-3.5" />
                          Отправить в СберБизнес
                        </Button>
                      ) : (
                        <span className="num text-xs text-muted-foreground">{d.externalId ?? "—"}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {/* Модалка настроек реквизитов и API */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="pr-8">Реквизиты и СберБизнес API</DialogTitle>
            <DialogDescription>
              Реквизиты используются при формировании файла 1CClientBankExchange. Сейчас работает режим «Мок / Песочница». Для боевого подключения СберБизнес API нужны переменные окружения SBERBANK_CLIENT_ID, SBERBANK_CLIENT_SECRET, SBERBANK_ACCESS_TOKEN и mTLS-сертификат организации (SBERBANK_CERT_PEM, SBERBANK_KEY_PEM).
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div>
              <Label>Банк</Label>
              <Input value={cfg.bankName} onChange={(e) => setCfg({ ...cfg, bankName: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Расчётный счёт (20 цифр)</Label>
                <Input value={cfg.accountNumber} onChange={(e) => setCfg({ ...cfg, accountNumber: e.target.value })} />
              </div>
              <div>
                <Label>БИК (9 цифр)</Label>
                <Input value={cfg.bik} onChange={(e) => setCfg({ ...cfg, bik: e.target.value })} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>ИНН организации</Label>
                <Input value={cfg.inn} onChange={(e) => setCfg({ ...cfg, inn: e.target.value })} />
              </div>
              <div>
                <Label>КПП</Label>
                <Input value={cfg.kpp} onChange={(e) => setCfg({ ...cfg, kpp: e.target.value })} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Корр. счёт банка</Label>
                <Input value={cfg.corrAccount} onChange={(e) => setCfg({ ...cfg, corrAccount: e.target.value })} />
              </div>
              <div>
                <Label>Счёт в СберБизнесе (для API)</Label>
                <Input value={cfg.sberAccountId} onChange={(e) => setCfg({ ...cfg, sberAccountId: e.target.value })} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>Отмена</Button>
            <Button onClick={handleSaveConfig} disabled={savingCfg}>{savingCfg ? "Сохранение…" : "Сохранить"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Модалка нового черновика платёжки */}
      <Dialog open={draftOpen} onOpenChange={setDraftOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Новый черновик платёжки поставщику</DialogTitle>
            <DialogDescription>Выберите поставщика из справочника или заполните реквизиты вручную.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div>
              <Label>Поставщик (из справочника)</Label>
              <select
                value={draftForm.supplierId}
                onChange={(e) => pickSupplier(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm"
              >
                <option value="">— Ввести вручную —</option>
                {data.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}{s.inn ? ` (ИНН ${s.inn})` : ""}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Получатель</Label>
                <Input value={draftForm.recipientName} onChange={(e) => setDraftForm({ ...draftForm, recipientName: e.target.value })} placeholder="ООО «Мельница»" />
              </div>
              <div>
                <Label>ИНН получателя</Label>
                <Input value={draftForm.recipientInn} onChange={(e) => setDraftForm({ ...draftForm, recipientInn: e.target.value })} placeholder="7701234567" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Сумма, ₽</Label>
                <Input type="number" step="0.01" value={draftForm.amountRub} onChange={(e) => setDraftForm({ ...draftForm, amountRub: e.target.value })} placeholder="18400" />
              </div>
              <div>
                <Label>БИК банка получателя</Label>
                <Input value={draftForm.recipientBik} onChange={(e) => setDraftForm({ ...draftForm, recipientBik: e.target.value })} placeholder="044525225" />
              </div>
            </div>
            <div>
              <Label>Назначение платежа</Label>
              <Input value={draftForm.purpose} onChange={(e) => setDraftForm({ ...draftForm, purpose: e.target.value })} placeholder="Оплата по счёту №412 за муку, без НДС" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraftOpen(false)}>Отмена</Button>
            <Button onClick={handleCreateDraft} disabled={savingDraft}>{savingDraft ? "Создание…" : "Создать черновик"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
