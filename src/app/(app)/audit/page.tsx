import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { listAudit } from "@/server/services/misc";
import { EmptyState, PageHeader, Section } from "@/components/kit/page";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/dates";
import { AuditFilters } from "./audit-filters";
import { AuditDetails } from "./audit-details";

export const metadata: Metadata = { title: "Журнал действий" };

const ENTITY_LABELS: Record<string, string> = {
  user: "Пользователь", session: "Сессия", project: "Проект открытия", budget_item: "Позиция сметы", budget_payment: "Оплата по смете",
  task: "Задача", transaction: "Операция", account: "Счёт", finance_category: "Статья", import_batch: "Импорт", participant: "Участник",
  contribution: "Вклад", loan: "Заём", repayment: "Погашение", payout: "Выплата", supplier: "Поставщик", attachment: "Файл",
  legal_entity: "Юрлицо", outlet: "Точка", export: "Экспорт",
};

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ entityType?: string; action?: string; cursor?: string }> }) {
  const ctx = await requirePagePerm("audit.view");
  const sp = await searchParams;
  const { rows, nextCursor } = await listAudit(ctx, { entityType: sp.entityType || undefined, action: sp.action || undefined, cursor: sp.cursor, limit: 100 });
  const qs = (extra: Record<string, string>) => new URLSearchParams({ ...(sp.entityType ? { entityType: sp.entityType } : {}), ...(sp.action ? { action: sp.action } : {}), ...extra }).toString();
  return (
    <>
      <PageHeader title="Журнал действий" description="Кто, что и когда изменил. Записи не редактируются и не удаляются из интерфейса." />
      <Section padded actions={<AuditFilters entityTypes={ENTITY_LABELS} entityType={sp.entityType ?? ""} action={sp.action ?? ""} />}>
        {rows.length === 0 ? (
          <EmptyState title="Записей нет" />
        ) : (
          <ul className="divide-y text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5">
                <span className="num w-36 shrink-0 text-xs text-muted-foreground">{formatDateTime(r.createdAt)}</span>
                <div className="min-w-0 flex-1">
                  <div><span className="font-medium">{r.user?.name ?? "Система"}</span> <span className="text-muted-foreground">· {r.action}</span></div>
                  <div className="text-xs text-muted-foreground">{ENTITY_LABELS[r.entityType] ?? r.entityType}{r.summary ? `: ${r.summary}` : ""}{r.ip ? ` · IP ${r.ip}` : ""}</div>
                </div>
                {(r.before != null || r.after != null) && <AuditDetails before={r.before} after={r.after} />}
              </li>
            ))}
          </ul>
        )}
        {(sp.cursor || nextCursor) && (
          <div className="mt-3 flex justify-between">
            {sp.cursor ? <Button variant="ghost" size="sm" asChild><Link href={`/audit?${qs({})}`}>К началу</Link></Button> : <span />}
            {nextCursor && <Button variant="outline" size="sm" asChild><Link href={`/audit?${qs({ cursor: nextCursor })}`}>Дальше</Link></Button>}
          </div>
        )}
      </Section>
    </>
  );
}
