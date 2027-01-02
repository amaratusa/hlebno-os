"use client";

import { useRouter } from "next/navigation";
import { Users } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { Pill } from "@/components/kit/page";
import { formatDate } from "@/lib/dates";

interface Row {
  id: string; name: string; phone: string | null; email: string | null; birthday: string | null; pdConsent: boolean; pdConsentAt: string | null; marketingConsent: boolean;
  bonusBalance?: number; totalSpentKop?: number; storefront?: {cardNumber:string}|null; tags: string | null; notes: string | null; _count: { orders: number }; [k: string]: unknown;
}

export function CustomersView({ rows, canEdit, canOrder, q }: { rows: Row[]; canEdit: boolean; canOrder: boolean; q: string }) {
  const router = useRouter();
  return (
    <ResourceManager<Row>
      title="Клиенты"
      description="База клиентов по 152-ФЗ: телефон, email и день рождения хранятся только при согласии на обработку ПДн; рассылки — только при отдельном согласии. При удалении клиента его заказы обезличиваются."
      apiPath="/customers"
      entityLabel="Клиент"
      newLabel="Клиент"
      rows={rows}
      canEdit={canEdit}
      createInitial={{ pdConsent: false, marketingConsent: false }}
      deleteHint="Карточка и контакты будут удалены, заказы останутся без привязки к клиенту (обезличены)."
      extraActions={canOrder ? [{ label: "Новый заказ", onSelect: (r) => router.push(`/orders/new?customerId=${r.id}`) }] : []}
      fields={[
        { name: "name", label: "Имя / название", type: "text", required: true },
        { name: "pdConsent", label: "Согласие на обработку ПДн получено", type: "checkbox", hint: "Без согласия контакты не сохраняются" },
        { name: "phone", label: "Телефон", type: "tel", showIf: (v) => !!v.pdConsent },
        { name: "email", label: "Email", type: "email", showIf: (v) => !!v.pdConsent },
        { name: "birthday", label: "День рождения", type: "date", showIf: (v) => !!v.pdConsent },
        { name: "marketingConsent", label: "Согласие на рекламные рассылки", type: "checkbox", showIf: (v) => !!v.pdConsent },
        { name: "tags", label: "Сегменты / метки", type: "text", placeholder: "через запятую: опт, кафе, постоянный", wide: true },
        { name: "notes", label: "Заметки", type: "textarea", wide: true },
      ]}
      search={(r) => `${r.name} ${r.phone ?? ""} ${(r.phone ?? "").replace(/\D/g, "")} ${r.email ?? ""} ${r.tags ?? ""} ${r.storefront?.cardNumber ?? ""}`}
      searchPlaceholder="Имя, телефон, email, метка"
      filters={[
        { key: "pd", label: "ПДн", options: [{ value: "1", label: "Есть согласие" }, { value: "0", label: "Без согласия" }], get: (r) => (r.pdConsent ? "1" : "0") },
        { key: "mk", label: "Рассылки", options: [{ value: "1", label: "Можно" }, { value: "0", label: "Нельзя" }], get: (r) => (r.marketingConsent ? "1" : "0") },
      ]}
      initialSearch={q}
      empty={{ icon: <Users />, title: "Клиентов пока нет", description: "Клиенты добавляются вручную и автоматически из заказов сайта (при согласии на обработку ПДн)." }}
      columns={[
        { key: "name", header: "Клиент", sort: (r) => r.name, cell: (r) => (
          <div className="min-w-0"><div className="truncate font-medium">{r.name || "Без имени"}</div><div className="truncate text-xs text-muted-foreground">{[r.phone, r.email].filter(Boolean).join(" · ") || "контакты не хранятся"}</div></div>
        ) },
        { key: "storefront", header: "Карта", hideSm: true, cell: (r) => {
          if (!r.storefront) return "—";
          const spent = Math.floor(Number(r.totalSpentKop ?? 0) / 100);
          const tier = spent >= 50000 ? "Про" : spent >= 15000 ? "Свой" : "Старт";
          return <Pill>{tier} · {r.storefront.cardNumber}</Pill>;
        } },
        { key: "bonus", header: "Бонусы", align: "right", sort: (r) => Number(r.bonusBalance ?? 0), cell: (r) => <span className="num">{r.bonusBalance ? `${r.bonusBalance} ₽` : "0"}</span> },
        { key: "orders", header: "Заказов", align: "right", sort: (r) => r._count.orders, cell: (r) => <span className="num">{r._count.orders}</span> },
        { key: "tags", header: "Метки", hideSm: true, cell: (r) => <div className="flex flex-wrap gap-1">{(r.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean).map((t) => <Pill key={t}>{t}</Pill>)}</div> },
        { key: "pd", header: "Согласия", cell: (r) => (
          <div className="flex flex-wrap gap-1">{r.pdConsent ? <Pill tone="olive" className="whitespace-nowrap">ПДн{r.pdConsentAt ? ` с ${formatDate(r.pdConsentAt.slice(0, 10))}` : ""}</Pill> : <Pill>нет ПДн</Pill>}{r.marketingConsent && <Pill tone="info">рассылки</Pill>}</div>
        ) },
      ]}
    />
  );
}
