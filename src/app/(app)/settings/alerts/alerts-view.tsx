"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Bell, CheckCircle2, MessageSquareWarning, Send, ShieldAlert } from "lucide-react";
import { PageHeader, Section, Pill, EmptyState } from "@/components/kit/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { getOwnerAlertsDashboard } from "@/server/ops/owner-alerts";

type AlertsData = Awaited<ReturnType<typeof getOwnerAlertsDashboard>>;

const EVENT_LABELS: Record<string, string> = {
  Z_REPORT: "Z-отчёт смены",
  REFUND: "Возврат / отмена чека",
  LOW_STOCK: "Критический остаток",
  LOW_REVIEW: "Низкий отзыв (≤ 3★)",
  TEST: "Тестовый алерт",
};

export function AlertsView({ initial }: { initial: AlertsData }) {
  const [data, setData] = useState<AlertsData>(initial);
  const [cfg, setCfg] = useState(initial.config);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [lastPreview, setLastPreview] = useState<{ status: string; message: string; errorText?: string | null } | null>(null);

  async function reload() {
    const res = await fetch("/api/ops/alerts");
    if (res.ok) setData(await res.json());
  }

  async function handleSave() {
    setSaving(true);
    try {
      const res = await fetch("/api/ops/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cfg),
      });
      if (!res.ok) throw new Error("Не удалось сохранить настройки");
      toast.success("Настройки Telegram-алертов сохранены");
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestAlert() {
    setTesting(true);
    try {
      const res = await fetch("/api/ops/alerts/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: cfg.chatId || data.linkedChatId || undefined }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Ошибка отправки");
      setLastPreview({ status: j.status, message: j.log?.message ?? "", errorText: j.errorText });
      if (j.status === "SENT") {
        toast.success("Тестовый алерт отправлен в Telegram!");
      } else if (j.status === "PREVIEW") {
        toast.info(`Превью алерта сохранено в журнал (${j.errorText || "проверьте Chat ID"})`);
      } else {
        toast.warning(`Telegram вернул ошибку: ${j.errorText || "проверьте Chat ID"}`);
      }
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Настройки · Контроль бизнеса"
        title="Telegram-алерты владельцу"
        description="Мгновенные уведомления в Telegram о ключевых событиях пекарни: закрытие смены, возвраты, остатки и низкие оценки."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleTestAlert} disabled={testing}>
              <Send className="mr-1.5 size-4" />
              {testing ? "Отправка…" : "Отправить тестовый алерт"}
            </Button>
            <Button size="sm" onClick={handleSave} disabled={saving}>
              {saving ? "Сохранение…" : "Сохранить настройки"}
            </Button>
          </div>
        }
      />

      {/* Статус бота */}
      <div className="flex flex-col gap-2 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-olive-soft text-olive">
            <Bell className="size-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">Бот @{data.botUsername}</span>
              {data.botConfigured ? (
                <Pill tone="olive">Токен бота подключён</Pill>
              ) : (
                <Pill tone="warning">Режим превью (задайте LADNO_TG_BOT_TOKEN)</Pill>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Триггеры работают неблокирующе (try/catch) и никогда не замедляют пробитие чека или закрытие смены.
            </p>
          </div>
        </div>
      </div>

      {/* Форма настроек */}
      <Section title="Канал доставки и события" padded>
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <div>
              <Label>Telegram Chat ID владельца</Label>
              <div className="mt-1 flex gap-2">
                <Input
                  value={cfg.chatId}
                  onChange={(e) => setCfg({ ...cfg, chatId: e.target.value })}
                  placeholder={data.linkedChatId ? `Авто: ${data.linkedChatId}` : "Например, 123456789"}
                  className="num"
                />
                {data.linkedChatId && !cfg.chatId && (
                  <Button type="button" variant="outline" size="sm" onClick={() => setCfg({ ...cfg, chatId: data.linkedChatId! })}>
                    Подставить мой
                  </Button>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Откройте @{data.botUsername}, нажмите /start — бот привяжет аккаунт автоматически, либо вставьте числовой Chat ID вручную.
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={cfg.enabled}
                onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })}
                className="size-4"
              />
              Включить отправку алертов владельцу
            </label>
          </div>

          <div className="space-y-2.5 rounded-xl border p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Типы событий</div>
            {[
              { key: "zReport", title: "Z-отчёт при закрытии смены", desc: "Выручка, количество чеков, средний чек и расхождение по кассе" },
              { key: "refunds", title: "Возвраты и отмены чеков", desc: "Сумма возврата/аннулирования, причина и ФИО кассира" },
              { key: "lowStock", title: "Критические остатки на складе", desc: "Сырьё и упаковка ниже минимального порога" },
              { key: "lowReviews", title: "Низкие отзывы клиентов (≤ 3★)", desc: "Оценка, номер заказа и текст комментария покупателя" },
            ].map((ev) => (
              <label key={ev.key} className="flex cursor-pointer items-start gap-2.5 rounded-lg p-1.5 hover:bg-muted/40">
                <input
                  type="checkbox"
                  checked={cfg[ev.key as keyof typeof cfg] as boolean}
                  onChange={(e) => setCfg({ ...cfg, [ev.key]: e.target.checked })}
                  className="mt-0.5 size-4"
                />
                <div>
                  <div className="text-sm font-medium">{ev.title}</div>
                  <div className="text-xs text-muted-foreground">{ev.desc}</div>
                </div>
              </label>
            ))}
          </div>
        </div>
      </Section>

      {lastPreview && (
        <Section title="Превью последнего тестового алерта" padded>
          <div className="flex items-start justify-between gap-3 rounded-lg bg-muted/50 p-3">
            <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed">{lastPreview.message}</pre>
            <Pill tone={lastPreview.status === "SENT" ? "olive" : lastPreview.status === "PREVIEW" ? "warning" : "danger"}>
              {lastPreview.status === "SENT" ? "Отправлено" : lastPreview.status === "PREVIEW" ? "Превью" : "Ошибка"}
            </Pill>
          </div>
          {lastPreview.errorText && <p className="mt-2 text-xs text-muted-foreground">{lastPreview.errorText}</p>}
        </Section>
      )}

      {/* Журнал отправок */}
      <Section title="Журнал алертов владельцу">
        {data.logs.length === 0 ? (
          <EmptyState
            icon={<MessageSquareWarning />}
            title="Алертов пока не было"
            description="Нажмите «Отправить тестовый алерт», чтобы проверить формат сообщения и доставку в Telegram."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Время (MSK)</th>
                  <th className="px-4 py-2.5 font-medium">Событие</th>
                  <th className="px-4 py-2.5 font-medium">Сообщение</th>
                  <th className="px-4 py-2.5 font-medium">Статус</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.logs.map((l) => (
                  <tr key={l.id}>
                    <td className="num whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                      {new Date(l.createdAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs font-medium">{EVENT_LABELS[l.eventType] ?? l.eventType}</td>
                    <td className="max-w-lg whitespace-pre-line px-4 py-2.5 text-xs">{l.message}</td>
                    <td className="px-4 py-2.5">
                      {l.deliveryStatus === "SENT" && (
                        <Pill tone="olive"><CheckCircle2 className="size-3" />Отправлено</Pill>
                      )}
                      {l.deliveryStatus === "PREVIEW" && (
                        <Pill tone="warning">Превью (лог)</Pill>
                      )}
                      {l.deliveryStatus === "FAILED" && (
                        <Pill tone="danger"><ShieldAlert className="size-3" />Ошибка</Pill>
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
  );
}
