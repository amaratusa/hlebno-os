"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ExternalLink, Loader2, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, Pill, Section, type Tone } from "@/components/kit/page";
import { EntityFormDialog, type Field } from "@/components/kit/entity-form";
import { DataTable } from "@/components/kit/data-table";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime, todayMsk, addDays } from "@/lib/dates";
import { INTEGRATION_STATUS_LABELS } from "@/lib/labels";
import type { AtolSettings } from "@/lib/pos/fiscal";
import { AtolCard } from "./atol-card";

type Opt = { value: string; label: string };
type St = keyof typeof INTEGRATION_STATUS_LABELS;
interface Item { key: string; title: string; description: string; env: string[]; docs: string; capabilities: string[]; notes: string | null; configured: boolean; status: St; canCheck: boolean; lastCheckAt: string | null; lastError: string | null; lastSyncAt: string | null }
interface Log { id: string; integration: string; action: string; status: "OK" | "ERROR" | "SKIPPED"; message: string; createdAt: string }
const TONE: Record<St, Tone> = { NOT_CONFIGURED: "neutral", UNCHECKED: "warning", CONFIGURED: "info", CONNECTED: "olive", ERROR: "danger" };

interface Action { key: string; label: string; fields?: Field[]; initial?: Record<string, unknown> }

export function IntegrationsView({ items, logs, accounts, atol }: { items: Item[]; logs: Log[]; accounts: Opt[]; atol: AtolSettings & { demo: boolean } }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ title: string; text: string } | null>(null);
  const [dialog, setDialog] = useState<{ item: Item; action: Action } | null>(null);

  const ACTIONS: Record<string, Action[]> = {
    tochka: [
      { key: "balances", label: "Остатки" },
      { key: "statement", label: "Загрузить выписку", fields: [
        { name: "tochkaAccountId", label: "Счёт в Точке (accountId)", type: "text", required: true, wide: true, hint: "Формат: номер счёта/БИК, как в списке счетов после проверки" },
        { name: "accountId", label: "Счёт в ХЛЕБНО OS", type: "select", required: true, options: accounts, wide: true },
        { name: "from", label: "С", type: "date", required: true }, { name: "to", label: "По", type: "date", required: true },
      ], initial: { from: addDays(todayMsk(), -30), to: todayMsk(), accountId: accounts[0]?.value } },
    ],
    iiko: [{ key: "catalog", label: "Загрузить номенклатуру", fields: [{ name: "organizationId", label: "ID организации iiko", type: "text", required: true, wide: true, hint: "Показывается в результате проверки подключения" }] }],
    telegram: [{ key: "test", label: "Тестовое сообщение" }, { key: "digest", label: "Отправить сводку дня" }],
  };

  async function run(item: Item, action: string, body: Record<string, unknown> = {}) {
    setBusy(`${item.key}:${action}`);
    try {
      const r = action === "check" ? await api<{ message: string; details?: unknown }>("POST", `/integrations/${item.key}/check`) : await api<unknown>("POST", `/integrations/${item.key}/actions/${action}`, body);
      const text = typeof r === "object" && r && "message" in r ? `${(r as { message: string }).message}${(r as { details?: unknown }).details ? `\n\n${JSON.stringify((r as { details?: unknown }).details, null, 2)}` : ""}` : JSON.stringify(r, null, 2);
      setResult({ title: item.title, text });
      toast.success("Выполнено");
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Ошибка");
    } finally { setBusy(null); router.refresh(); }
  }

  return (
    <>
      <PageHeader title="Интеграции" description="Статус «Подключено» появляется только после успешной проверки реальным запросом к сервису. Ключи хранятся в переменных окружения сервера (.env), не в базе и не в браузере." />
      <div className="grid gap-4 md:grid-cols-2">
        <AtolCard initial={atol} />
        {items.map((i) => (
          <Section key={i.key} padded title={<span className="flex items-center gap-2"><Plug className="size-4 text-muted-foreground" />{i.title}</span>} actions={<Pill tone={TONE[i.status]}>{INTEGRATION_STATUS_LABELS[i.status]}</Pill>}>
            <p className="text-sm">{i.description}</p>
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">{i.capabilities.map((c) => <li key={c}>{c}</li>)}</ul>
            {i.notes && <p className="mt-2 text-xs text-muted-foreground">{i.notes}</p>}
            <p className="mt-2 text-xs">Переменные: <span className="num text-muted-foreground">{i.env.join(", ")}</span></p>
            {i.lastError && <p className="mt-2 rounded-md bg-destructive/10 px-2 py-1 text-xs text-destructive">{i.lastError}</p>}
            {(i.lastCheckAt || i.lastSyncAt) && <p className="mt-1 text-xs text-muted-foreground">{i.lastCheckAt && `Проверка: ${formatDateTime(i.lastCheckAt)}`}{i.lastSyncAt && ` · синхронизация: ${formatDateTime(i.lastSyncAt)}`}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              {i.canCheck && <Button size="sm" variant="outline" disabled={!i.configured || !!busy} onClick={() => run(i, "check")}>{busy === `${i.key}:check` && <Loader2 className="animate-spin" />} Проверить</Button>}
              {(ACTIONS[i.key] ?? []).map((a) => (
                <Button key={a.key} size="sm" variant="outline" disabled={i.status !== "CONNECTED" || !!busy} onClick={() => (a.fields ? setDialog({ item: i, action: a }) : run(i, a.key))}>
                  {busy === `${i.key}:${a.key}` && <Loader2 className="animate-spin" />} {a.label}
                </Button>
              ))}
              <Button size="sm" variant="ghost" asChild><a href={i.docs} target="_blank" rel="noreferrer">Документация <ExternalLink /></a></Button>
            </div>
            {!i.configured && <p className="mt-2 text-xs text-muted-foreground">Не подключено: задайте переменные в .env на сервере и перезапустите приложение.</p>}
          </Section>
        ))}
        <Section padded title="Платежи: карта и СБП">
          <p className="text-sm text-muted-foreground">Терминал банка и QR СБП на кассе: выбор банка, поля подключения, проверка связи. Пока банк не выбран, карту подтверждает кассир вручную, СБП не подключён.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" asChild><Link href="/settings/payments">Настройки платежей</Link></Button>
            <Button size="sm" variant="ghost" asChild><Link href="/sales/payments">Сверка платежей с чеками</Link></Button>
          </div>
        </Section>
        <Section padded title="Без API: обмен файлами">
          <ul className="space-y-1.5 text-sm">
            <li><Link className="text-olive hover:underline" href="/finance/import">Импорт банковской выписки (CSV/XLSX)</Link> — любой банк, защита от дублей.</li>
            <li><Link className="text-olive hover:underline" href="/sales/receipts">Импорт отчёта кассы</Link> — iiko, Saby, Эвотор и др.</li>
            <li><Link className="text-olive hover:underline" href="/assortment">Импорт и экспорт ассортимента</Link>, <Link className="text-olive hover:underline" href="/warehouse/items">номенклатуры</Link>.</li>
            <li>Выгрузки для 1С и бухгалтера: операции, продажи, закупки, остатки, табель — кнопки «Экспорт» в разделах.</li>
          </ul>
        </Section>
      </div>
      {result && (
        <Section padded title={`Результат: ${result.title}`} className="mt-4" actions={<Button size="sm" variant="ghost" onClick={() => setResult(null)}>Скрыть</Button>}>
          <pre className="max-h-80 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">{result.text}</pre>
        </Section>
      )}
      <Section title="Журнал синхронизации" className="mt-4">
        <DataTable
          rows={logs}
          dense
          filters={[{ key: "i", label: "Интеграция", options: items.map((i) => ({ value: i.key, label: i.title })), get: (l) => l.integration }]}
          empty={<p className="px-4 py-6 text-sm text-muted-foreground">Записей нет.</p>}
          columns={[
            { key: "t", header: "Время", cell: (l) => <span className="num">{formatDateTime(l.createdAt)}</span> },
            { key: "i", header: "Интеграция", cell: (l) => items.find((i) => i.key === l.integration)?.title ?? l.integration },
            { key: "a", header: "Действие", hideSm: true, cell: (l) => l.action },
            { key: "s", header: "Статус", cell: (l) => <Pill tone={l.status === "OK" ? "olive" : l.status === "ERROR" ? "danger" : "neutral"}>{l.status}</Pill> },
            { key: "m", header: "Сообщение", cell: (l) => <span className="line-clamp-2 text-muted-foreground">{l.message}</span> },
          ]}
        />
      </Section>
      <EntityFormDialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog ? `${dialog.item.title}: ${dialog.action.label}` : ""}
        fields={dialog?.action.fields ?? []}
        initial={dialog?.action.initial ?? {}}
        submitLabel="Выполнить"
        onSubmit={async (p) => { const d = dialog!; await run(d.item, d.action.key, p); }}
      />
    </>
  );
}
