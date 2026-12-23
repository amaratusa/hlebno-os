"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ExternalLink,
  Headphones,
  RefreshCw,
  Search,
  ShoppingBag,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { formatDateTime } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { ORDER_PAYMENT_LABELS, ORDER_STATUS_LABELS } from "@/lib/labels";
import type { SupportDashboardData, SupportTicketItem } from "@/server/ops/support";

type StatusTab = "ALL" | "OPEN" | "IN_PROGRESS" | "CLOSED";

function ticketStatusBadge(status: string) {
  if (status === "OPEN") return <Pill tone="warning">Новое</Pill>;
  if (status === "IN_PROGRESS") return <Pill tone="info">В работе</Pill>;
  if (status === "CLOSED") return <Pill tone="olive">Закрыто</Pill>;
  return <Pill>{status}</Pill>;
}

function orderStatusTone(status: string): "olive" | "info" | "warning" | "danger" | "neutral" {
  if (status === "DONE") return "olive";
  if (status === "CANCELLED") return "danger";
  if (status === "READY" || status === "DELIVERING") return "info";
  if (status === "IN_PRODUCTION" || status === "CONFIRMED") return "warning";
  return "neutral";
}

function customerSearchQuery(t: SupportTicketItem): string | null {
  return t.customer?.phone || t.customer?.name || t.guestPhone || t.guestName || null;
}

export function SupportView({
  initial,
  initialStatus = "ALL",
  initialQ = "",
}: {
  initial: SupportDashboardData;
  initialStatus?: string;
  initialQ?: string;
}) {
  const normalizedInitialStatus: StatusTab =
    initialStatus === "OPEN" || initialStatus === "IN_PROGRESS" || initialStatus === "CLOSED"
      ? initialStatus
      : "ALL";

  const [data, setData] = useState<SupportDashboardData>(initial);
  const [status, setStatus] = useState<StatusTab>(normalizedInitialStatus);
  const [q, setQ] = useState(initialQ);
  const [loading, setLoading] = useState(false);

  async function reload(next?: { status?: StatusTab; q?: string }) {
    const s = next?.status ?? status;
    const query = next?.q ?? q;
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (s !== "ALL") sp.set("status", s);
      if (query.trim()) sp.set("q", query.trim());
      const res = await fetch(`/api/ops/support?${sp.toString()}`);
      if (!res.ok) throw new Error("Не удалось загрузить обращения");
      setData(await res.json());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }

  const tabs: { key: StatusTab; label: string; count: number }[] = [
    { key: "OPEN", label: "Открытые", count: data.counts.open },
    { key: "IN_PROGRESS", label: "В работе", count: data.counts.inProgress },
    { key: "CLOSED", label: "Закрытые", count: data.counts.closed },
    { key: "ALL", label: "Все", count: data.counts.all },
  ];

  return (
    <>
      <PageHeader
        title="Поддержка гостей"
        description="Обращения из Telegram-бота поддержки с прямыми ссылками на заказы, профили клиентов и ветки в Telegram."
        eyebrow={
          <div className="flex flex-wrap items-center gap-1.5">
            {data.config.bound ? (
              <Pill tone="olive">
                Группа привязана{data.config.groupTitle ? `: ${data.config.groupTitle}` : ""}
              </Pill>
            ) : (
              <Pill tone="warning">Ожидает /bind_support в группе</Pill>
            )}
            <a
              href={`https://t.me/${data.config.botUsername}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              @{data.config.botUsername}
              <ExternalLink className="size-3" />
            </a>
          </div>
        }
        actions={
          <Button
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void reload()}
          >
            <RefreshCw className={loading ? "animate-spin" : ""} />
            Обновить
          </Button>
        }
      />

      <Section padded className="mb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {tabs.map((tab) => {
              const active = status === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setStatus(tab.key);
                    void reload({ status: tab.key });
                  }}
                  className={
                    active
                      ? "inline-flex items-center gap-1.5 rounded-full bg-foreground px-3 py-1.5 text-xs font-medium text-background transition"
                      : "inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:text-foreground"
                  }
                >
                  <span>{tab.label}</span>
                  <span className={active ? "opacity-80" : "text-muted-foreground"}>{tab.count}</span>
                </button>
              );
            })}
          </div>

          <form
            className="flex w-full items-center gap-2 sm:w-80"
            onSubmit={(e) => {
              e.preventDefault();
              void reload({ q });
            }}
          >
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Обращение, заказ, имя, телефон, @user"
                className="pl-8"
              />
            </div>
            <Button type="submit" size="sm" variant="outline" disabled={loading}>
              Найти
            </Button>
          </form>
        </div>
      </Section>

      {data.tickets.length === 0 ? (
        <Section>
          <EmptyState
            icon={<Headphones />}
            title={
              data.counts.all === 0
                ? "Обращений пока нет"
                : "По выбранному фильтру ничего не найдено"
            }
            description={
              data.counts.all === 0
                ? data.config.bound
                  ? `Когда гость напишет в @${data.config.botUsername}, обращение появится здесь с контекстом профиля и заказа.`
                  : `Добавьте @${data.config.botUsername} администратором в супергруппу с темами и отправьте команду /bind_support.`
                : "Попробуйте выбрать вкладку «Все» или очистить строку поиска."
            }
            action={
              data.counts.all > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setStatus("ALL");
                    setQ("");
                    void reload({ status: "ALL", q: "" });
                  }}
                >
                  Сбросить фильтры
                </Button>
              ) : undefined
            }
          />
        </Section>
      ) : (
        <div className="space-y-3">
          {data.tickets.map((t) => {
            const custQuery = customerSearchQuery(t);
            const tgLabel = [
              t.guestName,
              t.guestUsername ? `@${t.guestUsername}` : null,
            ]
              .filter(Boolean)
              .join(" · ");

            return (
              <Section key={t.id} padded>
                <div className="flex flex-col gap-3">
                  {/* Шапка карточки обращения */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">Обращение #{t.number}</span>
                      {ticketStatusBadge(t.status)}
                      {t.assignedByName && (
                        <span className="text-xs text-muted-foreground">
                          Ответственный: <strong className="font-medium text-foreground">{t.assignedByName}</strong>
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Обновлено {formatDateTime(t.updatedAt)} MSK
                    </div>
                  </div>

                  {/* Профиль гостя и заказ */}
                  <div className="grid gap-3 md:grid-cols-2">
                    {/* Профиль */}
                    <div className="rounded-lg border border-border/60 bg-muted/20 p-3 text-sm">
                      <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        <User className="size-3.5" />
                        <span>Профиль гостя</span>
                      </div>

                      {t.customer ? (
                        <div className="space-y-1">
                          {t.profilesDiffer && (
                            <div className="text-xs text-amber-700 dark:text-amber-400">
                              Пишет в TG: {tgLabel || "Гость"}
                              {t.guestPhone ? ` · ${t.guestPhone}` : ""}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link
                              href={`/customers?q=${encodeURIComponent(t.customer.phone || t.customer.name)}`}
                              className="font-medium hover:underline"
                            >
                              {t.customer.name}
                            </Link>
                            {!t.profilesDiffer && t.guestUsername && (
                              <span className="text-xs text-muted-foreground">@{t.guestUsername}</span>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {[t.customer.phone, t.customer.email].filter(Boolean).join(" · ") || "Контакты не указаны"}
                          </div>
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            <Pill>
                              Карта: {t.customer.tier}
                              {t.customer.cardNumber ? ` · ${t.customer.cardNumber}` : ""}
                            </Pill>
                            <Pill>Бонусы: {t.customer.bonusBalance} ₽</Pill>
                            <Pill>Заказов: {t.customer.ordersCount}</Pill>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <div className="font-medium">{tgLabel || "Гость"}</div>
                          <div className="text-xs text-muted-foreground">
                            {t.guestPhone ? `Телефон: ${t.guestPhone}` : "Телефон не привязан · клиент в базе не найден"}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Заказ */}
                    <div className="rounded-lg border border-border/60 bg-muted/20 p-3 text-sm">
                      <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        <ShoppingBag className="size-3.5" />
                        <span>Заказ</span>
                      </div>

                      {t.order ? (
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link
                              href={`/orders/${t.order.id}`}
                              className="font-semibold text-foreground hover:underline"
                            >
                              Заказ №{t.order.number}
                            </Link>
                            <Pill tone={orderStatusTone(t.order.status)}>
                              {ORDER_STATUS_LABELS[t.order.status as keyof typeof ORDER_STATUS_LABELS] ?? t.order.status}
                            </Pill>
                            <Pill tone={t.order.paymentStatus === "PAID" ? "olive" : "neutral"}>
                              {ORDER_PAYMENT_LABELS[t.order.paymentStatus as keyof typeof ORDER_PAYMENT_LABELS] ?? t.order.paymentStatus}
                            </Pill>
                          </div>
                          <div className="text-xs text-muted-foreground">
                            <span className="font-medium text-foreground">{formatRub(t.order.totalKop)}</span>
                            {t.order.outletName ? ` · ${t.order.outletName}` : ""}
                            {` · ${t.order.isDelivery ? "Доставка" : "Самовывоз"}`}
                            {t.order.reviewScore ? ` · Отзыв ${t.order.reviewScore}/5` : ""}
                          </div>
                          {t.order.itemsSummary.length > 0 && (
                            <div className="text-xs text-muted-foreground">
                              {t.order.itemsSummary.join(", ")}
                              {t.order.itemsTotalCount > t.order.itemsSummary.length
                                ? ` …и ещё ${t.order.itemsTotalCount - t.order.itemsSummary.length}`
                                : ""}
                            </div>
                          )}
                        </div>
                      ) : t.orderNumber ? (
                        <div className="text-xs text-muted-foreground">
                          Заказ №{t.orderNumber} (не найден в ОС)
                        </div>
                      ) : (
                        <div className="text-xs text-muted-foreground">
                          Заказ не привязан. В ветке Telegram можно привязать командой{" "}
                          <code className="rounded bg-muted px-1 py-0.5 text-[11px]">/order N</code>.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Кнопки действий */}
                  <div className="flex flex-wrap items-center gap-2">
                    {t.order && (
                      <Button size="sm" variant="default" asChild>
                        <Link href={`/orders/${t.order.id}`}>Открыть заказ №{t.order.number}</Link>
                      </Button>
                    )}
                    {custQuery && (
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/customers?q=${encodeURIComponent(custQuery)}`}>Профиль клиента</Link>
                      </Button>
                    )}
                    {t.topicUrl && (
                      <Button size="sm" variant="outline" asChild>
                        <a href={t.topicUrl} target="_blank" rel="noopener noreferrer">
                          Открыть тему в Telegram
                          <ExternalLink className="size-3.5" />
                        </a>
                      </Button>
                    )}
                  </div>
                </div>
              </Section>
            );
          })}
        </div>
      )}
    </>
  );
}
