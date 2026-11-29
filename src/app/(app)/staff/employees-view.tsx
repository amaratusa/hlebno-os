"use client";

import { IdCard } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { Pill } from "@/components/kit/page";
import type { Field } from "@/components/kit/entity-form";
import { formatRub } from "@/lib/money";
import { formatDate, todayMsk, addDays } from "@/lib/dates";
import { EMPLOYEE_STATUS_LABELS, options, PAY_TYPE_LABELS } from "@/lib/labels";

type Opt = { value: string; label: string; legalEntityId?: string };
interface Row {
  id: string; fullName: string; position: string; phone: string | null; email: string | null; hiredOn: string | null; firedOn: string | null; payType: keyof typeof PAY_TYPE_LABELS;
  rateKop: number | null; status: keyof typeof EMPLOYEE_STATUS_LABELS; medicalBookUntil: string | null; outletId: string | null; outlet: { name: string } | null; user: { email: string } | null; [k: string]: unknown;
}
const POSITIONS = ["Управляющий", "Технолог", "Пекарь", "Помощник пекаря", "Кондитер", "Продавец-кассир", "Бариста", "Кладовщик", "Курьер", "Уборщик", "Бухгалтер"];
const RATE_UNIT: Record<string, string> = { HOURLY: "/ч", SHIFT: "/смена", MONTHLY: "/мес" };

export function EmployeesView({ rows, entities, outlets, users, canEdit, canPay }: { rows: Row[]; entities: Opt[]; outlets: Opt[]; users: Opt[]; canEdit: boolean; canPay: boolean }) {
  const soon = addDays(todayMsk(), 30);
  const fields: Field[] = [
    { name: "fullName", label: "ФИО", type: "text", required: true, wide: true },
    { name: "position", label: "Должность", type: "select", required: true, options: POSITIONS.map((p) => ({ value: p, label: p })) },
    { name: "legalEntityId", label: "Юрлицо (работодатель)", type: "select", required: true, options: entities, hidden: entities.length <= 1 },
    { name: "outletId", label: "Точка", type: "select", options: outlets, allowEmpty: true, emptyLabel: "Не закреплён" },
    { name: "phone", label: "Телефон", type: "tel" },
    { name: "email", label: "Email", type: "email" },
    { name: "hiredOn", label: "Дата приёма", type: "date" },
    { name: "firedOn", label: "Дата увольнения", type: "date" },
    { name: "medicalBookUntil", label: "Медкнижка действует до", type: "date" },
    { name: "userId", label: "Учётная запись в системе", type: "select", options: users, allowEmpty: true, emptyLabel: "Нет" },
    { name: "payType", label: "Оплата", type: "select", required: true, options: options(PAY_TYPE_LABELS) },
    ...(canPay ? [{ name: "rateKop", label: "Ставка", type: "money" as const, hint: "Видна только ролям с правом на зарплаты" }] : []),
    { name: "status", label: "Статус", type: "select", required: true, options: options(EMPLOYEE_STATUS_LABELS) },
    { name: "notes", label: "Заметки", type: "textarea", wide: true },
  ];
  return (
    <ResourceManager<Row>
      title="Сотрудники"
      description="Карточки сотрудников, точки, медкнижки, ставки (видны только с правом на зарплаты). Учётные записи и роли — в «Настройках → Пользователи»."
      apiPath="/employees"
      entityLabel="Сотрудник"
      newLabel="Сотрудник"
      rows={rows}
      canEdit={canEdit}
      createInitial={{ legalEntityId: entities[0]?.value, payType: "HOURLY", status: "ACTIVE" }}
      fields={fields}
      search={(r) => `${r.fullName} ${r.position} ${r.phone ?? ""}`}
      filters={[
        { key: "st", label: "Статус", options: options(EMPLOYEE_STATUS_LABELS), get: (r) => r.status },
        { key: "o", label: "Точка", options: outlets, get: (r) => r.outletId },
      ]}
      initialFilters={{ st: "ACTIVE" }}
      empty={{ icon: <IdCard />, title: "Сотрудников нет", description: "Добавьте сотрудников, чтобы составлять график смен и вести табель." }}
      columns={[
        { key: "n", header: "Сотрудник", sort: (r) => r.fullName, cell: (r) => (
          <div className="min-w-0"><div className="truncate font-medium">{r.fullName}</div><div className="truncate text-xs text-muted-foreground">{r.position}{r.outlet ? ` · ${r.outlet.name}` : ""}{r.phone ? ` · ${r.phone}` : ""}</div></div>
        ) },
        { key: "hired", header: "Принят", hideSm: true, sort: (r) => r.hiredOn, cell: (r) => <span className="num text-muted-foreground">{r.hiredOn ? formatDate(r.hiredOn) : "—"}</span> },
        { key: "med", header: "Медкнижка", cell: (r) => !r.medicalBookUntil ? <span className="text-muted-foreground">—</span> : (
          <Pill tone={r.medicalBookUntil < todayMsk() ? "danger" : r.medicalBookUntil <= soon ? "warning" : "neutral"}>до {formatDate(r.medicalBookUntil)}</Pill>
        ) },
        ...(canPay ? [{ key: "rate", header: "Ставка", align: "right" as const, cell: (r: Row) => <span className="num">{r.rateKop === null ? "—" : `${formatRub(r.rateKop)}${RATE_UNIT[r.payType]}`}</span> }] : []),
        { key: "st", header: "Статус", cell: (r) => <Pill tone={r.status === "ACTIVE" ? "olive" : "neutral"}>{EMPLOYEE_STATUS_LABELS[r.status]}</Pill> },
      ]}
    />
  );
}
