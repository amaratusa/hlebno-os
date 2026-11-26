"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Mail, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { EntityFormDialog, type Field } from "@/components/kit/entity-form";
import { Attachments } from "@/components/kit/attachments";
import { useConfirm } from "@/components/kit/confirm";
import { PAYMENT_TONE, TX_STATUS_TONE } from "@/components/kit/tones";
import { PAYMENT_STATUS_LABELS, SUPPLIER_STATUS_LABELS, TX_STATUS_LABELS } from "@/lib/labels";
import { formatDate, todayMsk } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { api, ApiError } from "@/lib/api-client";
import type { getSupplier } from "@/server/services/suppliers";
import { contactFields, priceFields, supplierFields } from "../fields";

type Data = Awaited<ReturnType<typeof getSupplier>>;
type Purchase = { source: "opening" | "finance"; id: string; date: string; title: string; amountKop: number; paidKop?: number; status: string; project?: { id: string; name: string } };

export function SupplierView({ data, canEdit }: { data: Data; canEdit: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [form, setForm] = useState<{ title: string; fields: Field[]; initial: Record<string, unknown>; submit: (p: Record<string, unknown>) => Promise<unknown> } | null>(null);
  const s = data.supplier;
  const purchases = data.purchases as Purchase[];

  async function remove(url: string, what: string, after?: () => void) {
    if (!(await confirm({ title: `Удалить ${what}?`, confirmLabel: "Удалить", destructive: true }))) return;
    try { await api("DELETE", url); toast.success("Удалено"); if (after) after(); else router.refresh(); } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); }
  }

  const info: [string, string | null][] = [
    ["ИНН / КПП", [s.inn, s.kpp].filter(Boolean).join(" / ") || null],
    ["Адрес", s.address], ["Сайт", s.website], ["Условия оплаты", s.paymentTerms], ["График поставок", s.deliverySchedule],
    ["Минимальный заказ", s.minOrderKop != null ? formatRub(s.minOrderKop) : null],
  ];

  return (
    <>
      <Link href="/suppliers" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3" /> Поставщики</Link>
      <PageHeader
        title={s.name}
        eyebrow={<Pill tone={s.status === "ACTIVE" ? "olive" : s.status === "PROSPECT" ? "info" : "neutral"}>{SUPPLIER_STATUS_LABELS[s.status]}</Pill>}
        actions={canEdit && (
          <>
            <Button size="sm" variant="outline" onClick={() => setForm({ title: "Поставщик", fields: supplierFields, initial: s, submit: (p) => api("PATCH", `/suppliers/${s.id}`, p) })}><Pencil /> Изменить</Button>
            <Button size="sm" variant="ghost" aria-label="Удалить" onClick={() => remove(`/suppliers/${s.id}`, "поставщика", () => router.push("/suppliers"))}><Trash2 /></Button>
          </>
        )}
      />
      {data.debtKop != null && (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
          <Metric label="Задолженность перед поставщиком" value={formatRub(data.debtKop)} tone={data.debtKop > 0 ? "warning" : "default"} hint="Неоплаченные подтверждённые суммы и плановые платежи" />
          <Metric label="Закупок и позиций" value={String(purchases.length)} />
          <Metric label="Цен в прайсе" value={String(s.prices.length)} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Section padded title="Реквизиты и условия">
          <dl className="space-y-2 text-sm">
            {(s.phone || s.email) && (
              <div className="flex flex-wrap gap-3">
                {s.phone && <a href={`tel:${s.phone}`} className="inline-flex items-center gap-1 hover:underline"><Phone className="size-3.5" />{s.phone}</a>}
                {s.email && <a href={`mailto:${s.email}`} className="inline-flex items-center gap-1 hover:underline"><Mail className="size-3.5" />{s.email}</a>}
              </div>
            )}
            {info.map(([k, v]) => v && <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}
            {s.assortment && <div><dt className="text-xs text-muted-foreground">Ассортимент</dt><dd className="whitespace-pre-wrap">{s.assortment}</dd></div>}
            {s.comment && <div><dt className="text-xs text-muted-foreground">Комментарий</dt><dd className="whitespace-pre-wrap">{s.comment}</dd></div>}
            {info.every(([, v]) => !v) && !s.assortment && !s.phone && !s.email && <p className="text-muted-foreground">Реквизиты не заполнены.</p>}
          </dl>
        </Section>
        <Section padded title="Контакты" actions={canEdit && <Button size="sm" variant="outline" onClick={() => setForm({ title: "Новый контакт", fields: contactFields, initial: {}, submit: (p) => api("POST", `/suppliers/${s.id}/contacts`, p) })}><Plus /> Контакт</Button>}>
          {s.contacts.length === 0 ? <EmptyState title="Контактов нет" /> : (
            <ul className="divide-y text-sm">
              {s.contacts.map((c) => (
                <li key={c.id} className="flex items-start gap-2 py-2">
                  <div className="flex-1"><div className="font-medium">{c.name}</div><div className="text-xs text-muted-foreground">{[c.position, c.phone, c.email].filter(Boolean).join(" · ")}</div></div>
                  {canEdit && <Button size="icon-sm" variant="ghost" aria-label="Удалить контакт" onClick={() => remove(`/supplier-contacts/${c.id}`, "контакт")}><Trash2 /></Button>}
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section padded title="Документы" description="Договоры, прайсы, сертификаты.">
          <Attachments entityType="supplier" entityId={s.id} items={data.attachments} canEdit={canEdit} />
        </Section>
      </div>

      <Section padded title="Прайс" className="mt-4" actions={canEdit && <Button size="sm" variant="outline" onClick={() => setForm({ title: "Новая цена", fields: priceFields, initial: { validFrom: todayMsk() }, submit: (p) => api("POST", `/suppliers/${s.id}/prices`, p) })}><Plus /> Цена</Button>}>
        {s.prices.length === 0 ? <EmptyState title="Цен нет" description="Добавьте цены, чтобы сравнивать поставщиков." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="text-xs text-muted-foreground"><tr className="border-b"><th className="py-2 text-left font-normal">Позиция</th><th className="text-left font-normal">Ед.</th><th className="text-left font-normal">С даты</th><th className="text-right font-normal">Цена</th><th /></tr></thead>
              <tbody>
                {s.prices.map((p) => (
                  <tr key={p.id} className="border-b last:border-0">
                    <td className="py-2">{p.itemName}{p.comment && <div className="text-xs text-muted-foreground">{p.comment}</div>}</td>
                    <td>{p.unit}</td>
                    <td className="num text-xs">{formatDate(p.validFrom)}</td>
                    <td className="num text-right font-medium">{formatRub(p.priceKop)}</td>
                    <td className="w-10 text-right">{canEdit && <Button size="icon-sm" variant="ghost" aria-label="Удалить цену" onClick={() => remove(`/supplier-prices/${p.id}`, "цену")}><Trash2 /></Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {data.debtKop != null && (
        <Section padded title="История закупок и платежей" className="mt-4">
          {purchases.length === 0 ? <EmptyState title="Закупок нет" description="Свяжите позиции сметы или расходы с этим поставщиком." /> : (
            <ul className="divide-y text-sm">
              {purchases.map((p) => (
                <li key={`${p.source}-${p.id}`} className="flex items-center gap-3 py-2">
                  <span className="num w-20 shrink-0 text-xs text-muted-foreground">{formatDate(p.date)}</span>
                  <div className="min-w-0 flex-1">
                    {p.source === "opening" && p.project ? <Link href={`/opening/${p.project.id}?item=${p.id}`} className="hover:underline">{p.title}</Link> : <span>{p.title}</span>}
                    <div className="text-xs text-muted-foreground">{p.source === "opening" ? `Смета: ${p.project?.name}` : "Финансовая операция"}</div>
                  </div>
                  {p.source === "opening"
                    ? <Pill tone={PAYMENT_TONE[p.status]}>{PAYMENT_STATUS_LABELS[p.status as keyof typeof PAYMENT_STATUS_LABELS]}</Pill>
                    : <Pill tone={TX_STATUS_TONE[p.status]}>{TX_STATUS_LABELS[p.status as keyof typeof TX_STATUS_LABELS]}</Pill>}
                  <span className="num w-28 text-right font-medium">{formatRub(p.amountKop)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {form && (
        <EntityFormDialog open onOpenChange={(o) => !o && setForm(null)} title={form.title} fields={form.fields} initial={form.initial}
          onSubmit={async (p) => { await form.submit(p); toast.success("Сохранено"); router.refresh(); }} />
      )}
    </>
  );
}
