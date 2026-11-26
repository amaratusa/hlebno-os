"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Loader2, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/dates";

interface Insight { intent: string; title: string; period: string | null; source: string; method: string; facts: { label: string; value: string }[]; forecast?: boolean; empty?: boolean }
interface Reply { question: string; answer: string; insights: Insight[]; usedModel: boolean }
interface Status { providerConfigured: boolean; externalAllowed: boolean; mode: string; examples: string[] }
interface Hist { id: string; question: string; answer: string; usedModel: boolean; createdAt: string }

export function AiView({ status, history, canManage }: { status: Status; history: Hist[]; canManage: boolean }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [replies, setReplies] = useState<Reply[]>([]);

  async function ask(question: string) {
    if (question.trim().length < 2) return;
    setBusy(true);
    try {
      const r = await api<Omit<Reply, "question">>("POST", "/ai/ask", { question });
      setReplies((s) => [{ question, ...r }, ...s]);
      setQ("");
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader
        title="AI-ассистент"
        description="Отвечает по данным ХЛЕБНО OS, доступным вашей роли. В каждом ответе — период, источник и методика; прогнозы отделены от фактов. Ассистент ничего не оплачивает и не отправляет."
        eyebrow={status.mode === "model" ? <Pill tone="olive">Модель подключена</Pill> : <Pill>Локальный режим</Pill>}
      />
      {status.mode !== "model" && (
        <div className="mb-4 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {status.providerConfigured
            ? <>Ключ AI-провайдера задан, но передача данных во внешнюю модель не разрешена. {canManage ? <Link className="text-olive hover:underline" href="/settings/system">Разрешить в системных настройках</Link> : "Разрешить может собственник или генеральный директор."} — только при наличии правового основания.</>
            : <>Внешняя модель не подключена (нет ключа AI_API_KEY). Ответы формирует сама система: те же расчёты, без свободного текста.</>}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <Section padded>
            <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="space-y-2">
              <Textarea rows={3} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Например: какая прибыль за последнюю неделю?" aria-label="Вопрос"
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) ask(q); }} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {status.examples.map((ex) => <button key={ex} type="button" onClick={() => ask(ex)} className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{ex}</button>)}
                </div>
                <Button type="submit" disabled={busy || q.trim().length < 2}>{busy ? <Loader2 className="animate-spin" /> : <Send />} Спросить</Button>
              </div>
            </form>
          </Section>
          {replies.length === 0 && (
            <Section padded><div className="flex items-center gap-3 text-sm text-muted-foreground"><Sparkles className="size-5" /> Задайте вопрос или выберите пример выше.</div></Section>
          )}
          {replies.map((r, i) => (
            <Section key={i} padded title={r.question} actions={<Pill tone={r.usedModel ? "olive" : "neutral"}>{r.usedModel ? "модель" : "расчёт системы"}</Pill>}>
              <p className="text-sm whitespace-pre-line">{r.answer}</p>
              {r.insights.map((ins) => (
                <div key={ins.intent} className="mt-3 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{ins.title}{ins.forecast && <Pill tone="warning">прогноз / рекомендация</Pill>}</div>
                  {ins.empty || ins.facts.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">Данных пока нет.</p> : (
                    <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                      {ins.facts.map((f, j) => <div key={j} className="flex justify-between gap-2 border-b border-dashed py-1"><dt className="text-muted-foreground">{f.label}</dt><dd className="num text-right">{f.value}</dd></div>)}
                    </dl>
                  )}
                  <p className="mt-2 text-xs text-muted-foreground">Период: {ins.period ?? "—"} · Источник: {ins.source} · Методика: {ins.method}</p>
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
