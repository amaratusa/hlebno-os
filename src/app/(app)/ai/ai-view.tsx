"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Loader2, RefreshCw, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { SignalsPanel, WhatIfPanel } from "./ai-panels";

interface Insight { intent: string; title: string; period: string | null; source: string; method: string; facts: { label: string; value: string; href?: string }[]; forecast?: boolean; empty?: boolean; href?: string }
interface Usage { promptTokens: number; completionTokens: number; totalTokens: number }
interface Caps { chatUsed: number; chatLimit: number; summariesUsed: number; summaryLimit: number }
interface UsageTotals { today: { calls: number; promptTokens: number; completionTokens: number; totalTokens: number }; week: { calls: number; promptTokens: number; completionTokens: number; totalTokens: number }; model: string | null; analyticsModel?: string | null }
interface Status { providerConfigured: boolean; externalAllowed: boolean; mode: string; examples: string[]; model?: string | null; caps?: Caps; usage?: UsageTotals }
interface DayForecast { date: string; weekdayLabel: string; forecastKop: number; samples: number }
interface BakeRec { name: string; forecastQty: number; onHand: number; recommendQty: number; reason: string }
interface Summary {
  text: string; usedModel: boolean; model: string | null; usage: Usage | null;
  revenueForecast: DayForecast[]; bake: BakeRec[]; at: string; caps: Caps; error?: string;
}
interface Reply { question: string; answer: string; insights: Insight[]; usedModel: boolean; model?: string | null; usage?: Usage | null }
interface Hist { id: string; question: string; answer: string; usedModel: boolean; createdAt: string }

const fmt = (d: string) => `${d.slice(8)}.${d.slice(5, 7)}`;
const tok = (n: number) => n.toLocaleString("ru-RU");

function usageLine(model: string | null | undefined, u: Usage | null | undefined, usedModel: boolean) {
  const bits = [`модель: ${model ?? (usedModel ? "подключена" : "расчёт системы")}`];
  if (u && (u.totalTokens || u.promptTokens)) bits.push(`токены ${tok(u.promptTokens)} / ${tok(u.completionTokens)} (всего ${tok(u.totalTokens)})`);
  return bits.join(" · ");
}

export function AiView({ status, history, summary: initial, canManage, embedded = false }: { status: Status; history: Hist[]; summary: Summary; canManage: boolean; embedded?: boolean }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [summary, setSummary] = useState(initial);
  const [st, setSt] = useState(status);

  useEffect(() => {
    if (st.mode !== "model" || summary.usedModel) return;
    let n = 0;
    const id = setInterval(async () => {
      n += 1;
      try {
        const s = await api<Summary>("GET", "/ai/summary");
        setSummary(s);
        if (s.usedModel || n >= 4) clearInterval(id);
      } catch { if (n >= 4) clearInterval(id); }
    }, 3000);
    return () => clearInterval(id);
  }, [st.mode, summary.usedModel]);

  async function ask(question: string) {
    if (question.trim().length < 2) return;
    setBusy(true);
    try {
      const r = await api<Omit<Reply, "question"> & { caps?: Caps }>("POST", "/ai/ask", { question });
      setReplies((s) => [{ question, ...r }, ...s]);
      if (r.caps) setSt((s) => ({ ...s, caps: r.caps }));
      setQ("");
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setBusy(false); }
  }

  async function refresh() {
    setRefreshing(true);
    try {
      const s = await api<Summary>("POST", "/ai/summary/refresh");
      setSummary(s);
      setSt((prev) => ({ ...prev, caps: s.caps }));
      if (s.error) toast.error(s.error);
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setRefreshing(false); }
  }

  const caps = summary.caps ?? st.caps;
  const refreshLeft = caps ? Math.max(0, caps.summaryLimit - caps.summariesUsed) : 0;
  const chatLeft = caps ? Math.max(0, caps.chatLimit - caps.chatUsed) : 0;

  return (
    <>
      {!embedded && (
        <PageHeader
          title="AI-ассистент"
          description="Сводка дня, прогноз выручки и рекомендации выпечки считаются системой; модель только объясняет эти числа. Ассистент ничего не оплачивает и не отправляет."
          eyebrow={st.mode === "model" ? <Pill tone="olive">Модель: {st.model ?? "подключена"}</Pill> : <Pill>Локальный режим</Pill>}
        />
      )}
      {st.mode !== "model" && (
        <div className="mb-4 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {st.providerConfigured
            ? <>Ключ AI-провайдера задан, но передача данных во внешнюю модель не разрешена. {canManage ? <Link className="text-olive hover:underline" href="/settings/system">Разрешить в системных настройках</Link> : "Разрешить может собственник или генеральный директор."} — только при наличии правового основания.</>
            : <>Внешняя модель не подключена (нет ключа AI_API_KEY). Прогноз и рекомендации всё равно считаются системой.</>}
        </div>
      )}
      {st.usage && st.usage.today.calls > 0 && (
        <p className="mb-3 text-xs text-muted-foreground">Расход токенов сегодня: {st.usage.today.calls} запр. · вход {tok(st.usage.today.promptTokens)} · выход {tok(st.usage.today.completionTokens)} · всего {tok(st.usage.today.totalTokens)}. За 7 дней: {tok(st.usage.week.totalTokens)} токенов.</p>
      )}

      {!embedded && <div className="mb-4"><SignalsPanel /></div>}

      <Section
        padded
        title="Сводка дня"
        description="Прогноз — среднее за тот же день недели по последним неделям"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={summary.usedModel ? "olive" : "neutral"}>{summary.usedModel ? "Текст: ИИ" : "Текст: шаблон"}</Pill>
            <Button variant="outline" size="sm" disabled={refreshing || st.mode !== "model" || refreshLeft <= 0} onClick={refresh}>
              {refreshing ? <Loader2 className="animate-spin" /> : <RefreshCw />} Обновить{caps ? ` (${refreshLeft})` : ""}
            </Button>
          </div>
        }
      >
        <p className="text-xs text-muted-foreground">{usageLine(summary.model, summary.usage, summary.usedModel)}</p>
        <p className="mt-2 whitespace-pre-line text-sm leading-relaxed">{summary.text}</p>
        {!!summary.revenueForecast?.length && (
          <div className="mt-3">
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">Прогноз выручки</div>
            <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
              {summary.revenueForecast.map((d) => (
                <li key={d.date} className="rounded-lg border px-2 py-1.5 text-center">
                  <div className="text-[11px] text-muted-foreground">{fmt(d.date)} {d.weekdayLabel}</div>
                  <div className="num text-sm font-medium">{d.samples ? formatRub(d.forecastKop) : "—"}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!summary.bake?.length && (
          <div className="mt-3">
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">Выпечка на завтра</div>
            <ul className="divide-y text-sm">
              {summary.bake.filter((b) => b.recommendQty > 0 || b.forecastQty > 0).slice(0, 10).map((b) => (
                <li key={b.name} className="py-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{b.name}</span>
                    <span className="num text-xs">{b.recommendQty > 0 ? `выпечь ${b.recommendQty} шт` : "не нужно"}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{b.reason}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <Section padded>
            <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="space-y-2">
              <Textarea rows={3} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Например: какой прогноз выручки и что выпечь завтра?" aria-label="Вопрос"
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) ask(q); }} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {st.examples.map((ex) => <button key={ex} type="button" onClick={() => ask(ex)} className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{ex}</button>)}
                </div>
                <div className="flex items-center gap-2">
                  {caps && <span className="text-[11px] text-muted-foreground">вопросов: {chatLeft}/{caps.chatLimit}</span>}
                  <Button type="submit" disabled={busy || q.trim().length < 2}>{busy ? <Loader2 className="animate-spin" /> : <Send />} Спросить</Button>
                </div>
              </div>
            </form>
          </Section>
          {!embedded && <WhatIfPanel />}
          {replies.length === 0 && (
            <Section padded><div className="flex items-center gap-3 text-sm text-muted-foreground"><Sparkles className="size-5" /> Задайте вопрос или выберите пример выше.</div></Section>
          )}
          {replies.map((r, i) => (
            <Section key={i} padded title={r.question} actions={<Pill tone={r.usedModel ? "olive" : "neutral"}>{r.usedModel ? "Текст: ИИ" : "расчёт системы"}</Pill>}>
              <p className="text-xs text-muted-foreground">{usageLine(r.model, r.usage, r.usedModel)}</p>
              <p className="mt-2 text-sm whitespace-pre-line">{r.answer}</p>
              {r.insights.map((ins) => (
                <div key={ins.intent} className="mt-3 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{ins.title}{ins.forecast && <Pill tone="warning">прогноз / рекомендация</Pill>}</div>
                  {ins.empty || ins.facts.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">Данных пока нет.</p> : (
                    <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                      {ins.facts.map((f, j) => <div key={j} className="flex justify-between gap-2 border-b border-dashed py-1"><dt className="text-muted-foreground">{f.href ? <Link className="hover:underline" href={f.href}>{f.label}</Link> : f.label}</dt><dd className="num text-right">{f.value}</dd></div>)}
                    </dl>
                  )}
                  <p className="mt-2 text-xs text-muted-foreground">Период: {ins.period ?? "—"} · Источник: {ins.source} · Методика: {ins.method}{ins.href && <> · <Link className="text-olive hover:underline" href={ins.href}>Открыть цифры</Link></>}</p>
                </div>
              ))}
            </Section>
          ))}
        </div>
        <Section padded title="История" className="lg:self-start">
          {history.length === 0 ? <p className="text-sm text-muted-foreground">Вопросов ещё не было.</p> : (
            <ul className="space-y-2 text-sm">
              {history.map((h) => (
                <li key={h.id}><button type="button" className="text-left hover:underline" onClick={() => ask(h.question)}>{h.question}</button><div className="text-xs text-muted-foreground">{formatDateTime(h.createdAt)}</div></li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
