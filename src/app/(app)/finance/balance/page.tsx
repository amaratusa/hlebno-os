import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { balanceSheet } from "@/server/services/ops/plan";
import { Metric, PageHeader, Section } from "@/components/kit/page";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";

export const metadata: Metadata = { title: "Управленческий баланс" };

export default async function BalancePage() {
  const ctx = await requirePagePerm("finance.view");
  const b = await balanceSheet(ctx);
  const row = (label: string, v: number, hint?: string) => (
    <div className="flex items-baseline justify-between gap-3 border-b border-dashed py-2 last:border-0">
      <span>{label}{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span><span className="num">{formatRub(v)}</span>
    </div>
  );
  return (
    <>
      <PageHeader title="Управленческий баланс" description={`На ${formatDate(b.asOf)}. Упрощённый: деньги на счетах, запасы по учётным ценам, дебиторская и кредиторская задолженность по плановым операциям, займы участников. Не заменяет бухгалтерскую отчётность.`} />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Metric label="Активы" value={formatRub(b.assets)} />
        <Metric label="Обязательства" value={formatRub(b.liabilities)} />
        <Metric label="Собственный капитал" value={formatRub(b.equity)} tone={b.equity < 0 ? "danger" : "olive"} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section padded title="Активы">
          {row("Деньги на счетах", b.cashKop, "остатки по проведённым операциям")}
          {row("Запасы", b.stockKop, b.stockUnpriced ? `без цены не учтено позиций: ${b.stockUnpriced}` : "сырьё, упаковка, готовая продукция")}
          {row("Дебиторская задолженность", b.receivableKop, "ожидаемые поступления")}
        </Section>
        <Section padded title="Обязательства">
          {row("Кредиторская задолженность", b.payableKop, "плановые и просроченные платежи")}
          {b.loansVisible ? row("Займы участников", b.participantLoansKop, "остаток к возврату") : <p className="py-2 text-sm text-muted-foreground">Займы участников скрыты (нет доступа к инвестициям).</p>}
        </Section>
      </div>
    </>
  );
}
