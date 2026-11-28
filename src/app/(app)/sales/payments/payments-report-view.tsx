"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/kit/confirm";
import { api, ApiError } from "@/lib/api-client";
import { Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { PeriodPicker } from "@/components/kit/period-picker";
import { formatRub } from "@/lib/money";
import { formatDate, formatDateTime } from "@/lib/dates";

interface Data {
  period: { from: string; to: string };
  receipts: { cashKop: number; cardKop: number; sbpKop: number; totalKop: number; count: number };
  legacy: { count: number; kop: number };
  transactions: { cardKop: number; sbpKop: number };
  diff: { cardKop: number; sbpKop: number };
  providers: { provider: string; providerTitle: string; emulated: boolean; channel: "CARD" | "SBP"; paymentsCount: number; paymentsKop: number; refundsCount: number; refundsKop: number; netKop: number; manualCount: number; manualKop: number; declined: number; cancelled: number; expired: number; errors: number }[];
  days: { date: string; receiptCardKop: number; receiptSbpKop: number; txCardKop: number; txSbpKop: number; diffCardKop: number; diffSbpKop: number }[];
  orphans: { id: string; createdAt: string; outlet: string; provider: string; channel: "CARD" | "SBP"; purpose: string; amountKop: number; remainingKop: number; emulated: boolean }[];
  ok: boolean;
}

const ch = (c: "CARD" | "SBP") => (c === "SBP" ? "СБП" : "Карта");
const diffCls = (v: number) => (v === 0 ? "text-muted-foreground" : "font-semibold text-destructive");
const sign = (v: number) => (v > 0 ? "+" : "") + formatRub(v);

export function PaymentsReportView({ data, outletScoped }: { data: Data; outletScoped: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  async function reverse(o: Data["orphans"][number]) {
    if (!(await confirm({ title: `Вернуть ${formatRub(o.remainingKop)} покупателю?`, description: `${ch(o.channel)}, ${o.outlet}. Деньги вернутся тем же способом через ${o.emulated ? "эмулятор" : "банк"}. Если покупка всё же состоялась, оформите продажу, а не возврат.`, confirmLabel: "Вернуть деньги", destructive: true }))) return;
    setBusy(o.id);
    try {
      await api("POST", `/pos/payments/${o.id}/reverse`, { reason: "Оплата без чека (сверка платежей)" });
      toast.success("Деньги возвращены");
      router.refresh();
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Не удалось вернуть оплату"); } finally { setBusy(null); }
  }
  const hasData = data.providers.length > 0 || data.days.length > 0 || data.orphans.length > 0;
  return (
    <>
      <PageHeader
        title="Платежи: сверка с чеками"
        description={<>Что провели банки и что записано в чеках кассы{outletScoped ? " по выбранной точке" : ""}. Нужна для сверки с выпиской банка (реестром эквайринга и СБП): сумма по провайдеру за день должна сойтись с реестром, а платежи — с чеками.</>}
        actions={<PeriodPicker from={data.period.from} to={data.period.to} />}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {data.ok ? <Pill tone="olive"><CheckCircle2 className="size-3" /> Платежи и чеки сходятся</Pill> : <Pill tone="danger"><TriangleAlert className="size-3" /> Есть расхождения</Pill>}
        {data.providers.some((p) => p.emulated) && <Pill tone="warning">Есть операции эмулятора: деньги не двигались</Pill>}
      </div>
      {data.legacy.count > 0 && <p className="mb-4 rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">Безналичные чеки без платёжной операции ({data.legacy.count} шт. на {formatRub(data.legacy.kop)}) пробиты до подключения платежей. В сверку они не входят: сравнивайте их с реестром банка по выписке.</p>}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Чеки: наличные" value={formatRub(data.receipts.cashKop)} hint={`${data.receipts.count} чек.`} />
        <Metric label="Чеки: карта" value={formatRub(data.receipts.cardKop)} hint={`платежи ${formatRub(data.transactions.cardKop)}`} tone={data.diff.cardKop ? "danger" : "default"} />
        <Metric label="Чеки: СБП" value={formatRub(data.receipts.sbpKop)} hint={`платежи ${formatRub(data.transactions.sbpKop)}`} tone={data.diff.sbpKop ? "danger" : "default"} />
        <Metric label="Расхождение" value={sign(data.diff.cardKop + data.diff.sbpKop)} hint="платежи минус чеки" tone={data.diff.cardKop || data.diff.sbpKop ? "danger" : "olive"} />
      </div>
      {!hasData ? (
        <Section padded title="Нет данных"><p className="text-sm text-muted-foreground">За период нет безналичных операций. Продажи по карте и СБП появятся здесь после первых оплат.</p></Section>
      ) : (
        <div className="grid gap-4">
          <Section padded title="По провайдерам" description="Чистая сумма = оплаты минус возвраты. Её сверяют с реестром банка за тот же период.">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-1.5 pr-3 font-medium">Провайдер</th><th className="py-1.5 pr-3 font-medium">Канал</th><th className="py-1.5 pr-3 text-right font-medium">Оплаты</th><th className="py-1.5 pr-3 text-right font-medium">Возвраты</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Чистая сумма</th><th className="py-1.5 pr-3 text-right font-medium">Вручную</th><th className="py-1.5 text-right font-medium">Отказы / отмены / истекло</th>
                </tr></thead>
                <tbody>
                  {data.providers.map((p) => (
                    <tr key={`${p.provider}:${p.channel}`} className="border-b last:border-0">
                      <td className="py-1.5 pr-3">{p.providerTitle}{p.emulated && <Pill tone="warning" className="ml-2">эмулятор</Pill>}</td>
                      <td className="py-1.5 pr-3">{ch(p.channel)}</td>
                      <td className="num py-1.5 pr-3 text-right">{formatRub(p.paymentsKop)} <span className="text-xs text-muted-foreground">· {p.paymentsCount}</span></td>
                      <td className="num py-1.5 pr-3 text-right">{formatRub(p.refundsKop)} <span className="text-xs text-muted-foreground">· {p.refundsCount}</span></td>
                      <td className="num py-1.5 pr-3 text-right font-semibold">{formatRub(p.netKop)}</td>
                      <td className="num py-1.5 pr-3 text-right">{p.manualCount ? `${formatRub(p.manualKop)} · ${p.manualCount}` : "—"}</td>
                      <td className="num py-1.5 text-right text-muted-foreground">{p.declined + p.errors} / {p.cancelled} / {p.expired}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
          <Section padded title="По дням" description="Дата — день чека (МСК). Расхождение: платежи минус чеки.">
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] whitespace-nowrap">
                <thead><tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-1.5 pr-3 font-medium">День</th><th className="py-1.5 pr-3 text-right font-medium">Карта: чеки</th><th className="py-1.5 pr-3 text-right font-medium">Карта: платежи</th><th className="py-1.5 pr-3 text-right font-medium">Δ</th>
                  <th className="py-1.5 pr-3 text-right font-medium">СБП: чеки</th><th className="py-1.5 pr-3 text-right font-medium">СБП: платежи</th><th className="py-1.5 text-right font-medium">Δ</th>
                </tr></thead>
                <tbody>
                  {data.days.map((d) => (
                    <tr key={d.date} className="border-b last:border-0">
                      <td className="py-1.5 pr-3">{formatDate(d.date)}</td>
                      <td className="num py-1.5 pr-3 text-right">{formatRub(d.receiptCardKop)}</td><td className="num py-1.5 pr-3 text-right">{formatRub(d.txCardKop)}</td><td className={`num py-1.5 pr-3 text-right ${diffCls(d.diffCardKop)}`}>{d.diffCardKop ? sign(d.diffCardKop) : "0"}</td>
                      <td className="num py-1.5 pr-3 text-right">{formatRub(d.receiptSbpKop)}</td><td className="num py-1.5 pr-3 text-right">{formatRub(d.txSbpKop)}</td><td className={`num py-1.5 text-right ${diffCls(d.diffSbpKop)}`}>{d.diffSbpKop ? sign(d.diffSbpKop) : "0"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
          {data.orphans.length > 0 && (
            <Section padded title="Оплата прошла, чека нет" description="Банк принял деньги, но чек не пробит (закрыли окно, сбой связи). Верните деньги покупателю кнопкой справа или оформите продажу на кассе.">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 pr-3 font-medium">Время</th><th className="py-1.5 pr-3 font-medium">Точка</th><th className="py-1.5 pr-3 font-medium">Канал</th><th className="py-1.5 pr-3 font-medium">Провайдер</th><th className="py-1.5 pr-3 text-right font-medium">Сумма не возвращена</th><th className="py-1.5" /></tr></thead>
                  <tbody>
                    {data.orphans.map((o) => (
                      <tr key={o.id} className="border-b last:border-0"><td className="py-1.5 pr-3">{formatDateTime(o.createdAt)}</td><td className="py-1.5 pr-3">{o.outlet}</td><td className="py-1.5 pr-3">{ch(o.channel)}</td><td className="py-1.5 pr-3">{o.provider}{o.emulated ? " (эмулятор)" : ""}</td><td className="num py-1.5 pr-3 text-right font-semibold text-destructive">{formatRub(o.remainingKop)}</td><td className="py-1.5 text-right"><Button size="sm" variant="outline" disabled={busy === o.id} onClick={() => void reverse(o)}>Вернуть</Button></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          )}
        </div>
      )}
    </>
  );
}
