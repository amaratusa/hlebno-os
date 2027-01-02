import { after } from "next/server";
import { db } from "../../db";
import { audit } from "../../audit";
import { assertPerm, can, type AuthCtx } from "../../auth/context";
import { loadTxInputs } from "../finance";
import { aiChat, aiConfigured, analyticsModelName, recordAiUsage, summarizeAiUsage } from "../../integrations/others";
import { isDemo } from "../../demo";
import { getSetting } from "../settings";
import { salesLite } from "./insights";
import { purchaseRecommendations } from "./purchasing";
import { budgetReport } from "./plan";
import { costOf, recipeInclude } from "./recipes";
import { profitAndLoss } from "@/lib/calc/finance";
import { summarize } from "@/lib/calc/sales";
import { marginBp } from "@/lib/calc/recipe";
import { participantFigures } from "@/lib/calc/investments";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";
import { collectAnalytics, entityKey, type AnalyticsBundle } from "./ai-aggregates";
import { badRequest, forbidden } from "../../errors";
import { assignedOutlet } from "../../auth/outlet-scope";
import { TOOL_INTENTS, analystSignals } from "./ai-tools";
import { formatRub, toKop } from "@/lib/money";

export interface Fact { label: string; value: string; href?: string }
export interface Insight {
  intent: string;
  title: string;
  period: string | null;
  source: string;
  method: string;
  facts: Fact[];
  /** Прогноз/рекомендация, а не факт. */
  forecast?: boolean;
  empty?: boolean;
  /** Раздел, где видны исходные цифры. */
  href?: string;
}

function isTomorrowProductionQuestion(question: string) {
  const tomorrow = /(?<![а-яё])завтра(?![а-яё])/i.test(question);
  const production = /испеч|испек|выпеч|выпек|выпечк|испечём|печ[ьие]|выпуск|производств|приготовить/i.test(question);
  return tomorrow && production && !/выходн/i.test(question);
}

const fmtDate = (s: string) => s.split("-").reverse().join(".");
const pct = (bp: number | null) => (bp === null ? "—" : `${(bp / 100).toFixed(1).replace(".", ",")}%`);

type Intent = { key: string; match: RegExp; perm: () => boolean; run: (ctx: AuthCtx) => Promise<Insight> };

const INTENTS: Intent[] = [
  {
    key: "profit_week", match: /прибыл|убыт|заработ|p&l|доход.*расход/i, perm: () => true,
    run: async (ctx) => {
      if (!can(ctx, "finance.view")) throw forbidden("Нет доступа к финансам");
      const to = todayMsk(), from = addDays(to, -6);
      const p = profitAndLoss(await loadTxInputs(ctx, { from, to }), from, to);
      return {
        intent: "profit_week", title: "Прибыль за последние 7 дней", period: `${fmtDate(from)} — ${fmtDate(to)}`,
        source: "Финансы: проведённые операции (статус «Проведена»)", method: "Доходы − расходы по статьям P&L; переводы между счетами и инвестиционные операции не учитываются",
        facts: [
          { label: "Выручка", value: formatRub(p.revenue) },
          { label: "Расходы (операционные)", value: formatRub(p.revenue - p.operatingProfit) },
          { label: "Операционная прибыль", value: formatRub(p.operatingProfit) },
          { label: "Чистая прибыль", value: formatRub(p.netProfit) },
        ],
        empty: p.revenue === 0 && p.netProfit === 0,
      };
    },
  },
  {
    key: "top_margin", match: /маржинал|выгодн|самые прибыльн|наценк/i, perm: () => true,
    run: async (ctx) => {
      if (!can(ctx, "recipes.view") && !can(ctx, "assortment.edit")) throw forbidden("Нет доступа к себестоимости");
      const [products, recipes] = await Promise.all([
        db.product.findMany({ where: { isActive: true, priceKop: { not: null } } }),
        db.recipe.findMany({ where: { status: "ACTIVE", productId: { not: null } }, include: recipeInclude }),
      ]);
      const cost = new Map(recipes.map((r) => [r.productId!, costOf(r).unitCostKop]));
      const rows = products
        .map((p) => { const c = cost.get(p.id) ?? (p.manualCostKop === null ? null : Number(p.manualCostKop)); return { name: p.name, m: c === null ? null : marginBp(Number(p.priceKop), c) }; })
        .filter((r) => r.m !== null).sort((a, b) => b.m! - a.m!).slice(0, 7);
      return {
        intent: "top_margin", title: "Самые маржинальные товары", period: "на текущие цены",
        source: "Ассортимент (розничная цена) и активные техкарты (себестоимость по текущим ценам сырья)", method: "Маржа = (цена − себестоимость единицы) / цена",
        facts: rows.map((r) => ({ label: r.name, value: pct(r.m) })), empty: rows.length === 0,
      };
    },
  },
  {
    key: "cost_change", match: /себестоим|подорож|цен[аы] (на )?сырь|закупочн/i, perm: () => true,
    run: async (ctx) => {
      if (!can(ctx, "warehouse.view") && !can(ctx, "purchasing.view") && !can(ctx, "recipes.view")) throw forbidden("Нет доступа к закупочным ценам");
      const since = parseDateOnly(addDays(todayMsk(), -60));
      const rec = await db.stockMovement.findMany({ where: { type: "RECEIPT", unitCostKop: { not: null }, legalEntityId: { in: ctx.legalEntityIds } }, include: { item: true }, orderBy: { date: "asc" } });
      const by = new Map<string, { name: string; first: number; last: number; firstDate: Date }>();
      for (const m of rec) {
        const c = Number(m.unitCostKop);
        const cur = by.get(m.itemId);
        if (!cur) by.set(m.itemId, { name: m.item.name, first: c, last: c, firstDate: m.date });
        else { if (m.date < since) { cur.first = c; cur.firstDate = m.date; } cur.last = c; }
      }
      const rows = [...by.values()].filter((r) => r.first !== r.last).map((r) => ({ ...r, ch: Math.round(((r.last - r.first) * 10000) / r.first) })).sort((a, b) => Math.abs(b.ch) - Math.abs(a.ch)).slice(0, 8);
      return {
        intent: "cost_change", title: "Изменение закупочных цен сырья", period: "последние 60 дней",
        source: "Склад: приходы с ценой (история цен)", method: "Сравнение цены первого и последнего прихода; себестоимость техкарт пересчитывается по последней цене",
        facts: rows.map((r) => ({ label: r.name, value: `${formatRub(r.first)} → ${formatRub(r.last)} (${r.ch > 0 ? "+" : ""}${pct(r.ch)})` })), empty: rows.length === 0,
      };
    },
  },
  {
    key: "purchase_needs", match: /закуп|заказать|докупить|потребност|не хватает/i, perm: () => true,
    run: async (ctx) => {
      if (!can(ctx, "purchasing.view")) throw forbidden("Нет доступа к закупкам");
      const r = await purchaseRecommendations(ctx, 7);
      return {
        intent: "purchase_needs", title: "Потребность в закупках на 7 дней", period: `${fmtDate(todayMsk())} — ${fmtDate(addDays(todayMsk(), 7))}`, forecast: true,
        source: "План производства, остатки складов, минимальные остатки, отправленные заявки по складам", method: "Потребность = расход по плану + минимальный остаток − остаток − уже заказано",
        facts: r.slice(0, 12).map((x) => ({ label: `${x.name} · ${x.warehouse.name}`, value: x.recommendMilli > 0 ? `${(x.recommendMilli / 1000).toLocaleString("ru-RU")} ${x.unit}${x.supplier ? ` · ${x.supplier.name}` : ""}` : "Дефицит покрывает ожидаемая поставка" })), empty: r.length === 0,
      };
    },
  },
  {
    key: "budget_overrun", match: /бюджет|превыш|перерасход|смет/i, perm: () => true,
    run: async (ctx) => {
      if (!can(ctx, "finance.view")) throw forbidden("Нет доступа к финансам");
      const month = todayMsk().slice(0, 7);
      const r = await budgetReport(ctx, month);
      const over = r.rows.filter((x) => x.over);
      return {
        intent: "budget_overrun", title: "Превышение бюджета по статьям", period: month,
        source: "Финансы: бюджет месяца и проведённые операции", method: "Факт расходов по статье больше плана",
        facts: over.map((o) => ({ label: o.categoryName, value: `план ${formatRub(o.plannedKop)}, факт ${formatRub(o.actualKop)}` })), empty: r.rows.length === 0,
      };
    },
  },
  {
    key: "owners", match: /вложен|инвест|собственник|участник|учредител/i, perm: () => true,
    run: async (ctx) => {
      if (!can(ctx, "investments.view")) throw forbidden("Нет доступа к инвестициям");
      const ps = await db.participant.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds } }, include: { contributions: true, loans: { include: { repayments: true } }, payouts: true } });
      const facts = ps.map((p) => {
        const f = participantFigures(
          p.contributions.map((c) => ({ type: c.type, purpose: c.purpose, amountKop: toKop(c.amountKop), status: c.status, valuationAgreed: c.valuationAgreed })),
          p.loans.map((l) => ({ principalKop: toKop(l.principalKop), status: l.status, repayments: l.repayments.map((r) => ({ amountKop: toKop(r.amountKop), kind: r.kind, status: r.status })) })),
          p.payouts.map((x) => ({ type: x.type, amountKop: toKop(x.amountKop), status: x.status })),
        );
        return { label: p.displayName, value: `уставный капитал ${formatRub(f.charterPaid)}, вложения ${formatRub(f.investmentsPaid)}, займы к возврату ${formatRub(f.loansOutstanding)}` };
      });
      return {
        intent: "owners", title: "Вложения собственников", period: "на сегодня", source: "Инвестиции: проведённые взносы, займы и выплаты",
        method: "Уставный капитал, вложения и займы считаются раздельно и не суммируются", facts, empty: facts.length === 0,
      };
    },
  },
  {
    key: "weekend_plan", match: /выходн|план выпуска|производств|испеч|выпуск/i, perm: () => true,
    run: async (ctx) => {
      if (!can(ctx, "production.view")) throw forbidden("Нет доступа к производству");
      const today = todayMsk();
      const d = parseDateOnly(today);
      const toSat = (6 - d.getUTCDay() + 7) % 7;
      const sat = addDays(today, toSat), sun = addDays(sat, 1);
      const tasks = await db.productionTask.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, date: { gte: parseDateOnly(sat), lte: parseDateOnly(sun) }, status: { not: "CANCELLED" } }, include: { recipe: true } });
      const by = new Map<string, number>();
      for (const t of tasks) by.set(t.recipe.name, (by.get(t.recipe.name) ?? 0) + t.plannedQty);
      return {
        intent: "weekend_plan", title: "План выпуска на выходные", period: `${fmtDate(sat)} — ${fmtDate(sun)}`, source: "Производство: задания", method: "Сумма запланированных изделий по техкартам",
        facts: [...by].map(([name, q]) => ({ label: name, value: `${q} шт` })), empty: tasks.length === 0,
      };
    },
  },
  {
    key: "sales", match: /продаж|выручк|средн(ий|его) чек|чеки|продал/i, perm: () => true,
    run: async (ctx) => {
      if (!can(ctx, "sales.view")) throw forbidden("Нет доступа к продажам");
      const to = todayMsk(), from = addDays(to, -6);
      const s = summarize(await salesLite(ctx, from, to));
      return {
        intent: "sales", title: "Продажи за 7 дней", period: `${fmtDate(from)} — ${fmtDate(to)}`, source: "Продажи: чеки, введённые вручную или загруженные из кассы", method: "Выручка без возвратов; средний чек = выручка / число чеков",
        facts: [
          { label: "Выручка (нетто)", value: formatRub(s.netKop) },
          { label: "Чеков", value: String(s.checks) },
          { label: "Средний чек", value: s.avgCheckKop === null ? "—" : formatRub(s.avgCheckKop) },
          ...s.byProduct.slice(0, 5).map((p) => ({ label: `Топ: ${p.name}`, value: formatRub(p.amountKop) })),
        ],
        empty: s.checks === 0,
      };
    },
  },
];

export const AI_EXAMPLES = [
  "Какая прибыль за неделю?",
  "Какие товары самые маржинальные?",
  "Как изменилась себестоимость сырья?",
  "Что нужно закупить?",
  "Где превышен бюджет?",
  "Сколько вложили собственники?",
  "Какой план выпуска на выходные?",
  "Какие продажи за неделю?",
  "Какой прогноз выручки на неделю?",
  "Сколько выпечь завтра?",
  "Что требует внимания?",
  "Как с доставкой?",
  "Что во входящих ЭДО?",
  "Где выросли списания?",
  "Как с опозданиями на смену?",
  "Как команда против норм?",
];

/** Ссылки на разделы с исходными цифрами для встроенных ответов. */
const INTENT_HREF: Record<string, string> = {
  profit_week: "/finance/reports", top_margin: "/recipes", cost_change: "/purchasing", purchase_needs: "/purchasing/recommendations",
  budget_overrun: "/finance/budget", owners: "/investments", weekend_plan: "/production", sales: "/sales",
};
/** Эти ответы считаются по всей компании — управляющему точки они не показываются. */
const COMPANY_ONLY = new Set(["profit_week", "budget_overrun", "owners", "purchase_needs", "weekend_plan"]);

const DEMO_CHAT_CAP = 20;
const DEMO_SUMMARY_CAP = 2;
const PROD_CHAT_CAP = 40;
const PROD_SUMMARY_CAP = 5;

async function countAiSource(source: string, from: Date) {
  const rows = await db.integrationLog.findMany({
    where: { integration: "ai", action: "usage", createdAt: { gte: from } },
    select: { details: true },
  });
  return rows.filter((r) => (r.details as { source?: string } | null)?.source === source).length;
}

async function analyticsCaps(demo: boolean) {
  const today = todayMsk();
  const from = new Date(`${today}T00:00:00+03:00`);
  const [chatUsed, summariesUsed] = await Promise.all([countAiSource("analytics-chat", from), countAiSource("analytics-summary", from)]);
  return {
    chatUsed,
    chatLimit: demo ? DEMO_CHAT_CAP : PROD_CHAT_CAP,
    summariesUsed,
    summaryLimit: demo ? DEMO_SUMMARY_CAP : PROD_SUMMARY_CAP,
  };
}

export async function aiStatus(ctx: AuthCtx) {
  assertPerm(ctx, "ai.use");
  const caps = await analyticsCaps(isDemo());
  const usage = await summarizeAiUsage();
  const model = analyticsModelName();
  // На демо гость-собственник может пользоваться аналитикой (с дневным лимитом); продавец без ai.use сюда не попадает.
  if (isDemo()) {
    const ready = aiConfigured();
    return {
      providerConfigured: ready, externalAllowed: ready,
      mode: ready ? "model" as const : "local" as const,
      examples: AI_EXAMPLES, model: ready ? model : null, caps, usage,
    };
  }
  const allow = (await getSetting<boolean>("ai.allowExternal")) ?? false;
  const ready = aiConfigured() && allow;
  return {
    providerConfigured: aiConfigured(), externalAllowed: allow,
    mode: ready ? "model" as const : "local" as const,
    examples: AI_EXAMPLES, model: ready ? model : null, caps, usage,
  };
}

function deferJob(job: () => Promise<void>) {
  const run = () => { void job().catch((e) => { console.error("[ai.summary] фоновая сводка не удалась", e instanceof Error ? e.message : e); }); };
  try { after(run); } catch { run(); }
}

type StoredSummary = {
  text: string; usedModel: boolean; model: string | null;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number } | null;
  revenueForecast: AnalyticsBundle["revenueForecast"];
  bake: AnalyticsBundle["bake"];
  at: string;
};

async function summaryKey(ctx: AuthCtx, day: string) {
  // Сводка управляющего — по его точке, поэтому кэшируется отдельно от сводки по всей компании.
  const point = await assignedOutlet(ctx);
  return `ai-day-summary:${entityKey(ctx)}${point ? `:outlet:${point.id}` : ""}:${day}`;
}

async function readSummary(ctx: AuthCtx, day: string): Promise<StoredSummary | null> {
  const row = await db.integrationLog.findUnique({ where: { dedupeKey: await summaryKey(ctx, day) } });
  if (!row?.details || typeof row.details !== "object") return null;
  return row.details as unknown as StoredSummary;
}

async function writeSummary(ctx: AuthCtx, day: string, data: StoredSummary) {
  const key = await summaryKey(ctx, day);
  await db.integrationLog.upsert({
    where: { dedupeKey: key },
    create: { integration: "ai", action: "day-summary", status: data.usedModel ? "OK" : "PENDING", message: data.text.slice(0, 4000), dedupeKey: key, details: data as never },
    update: { status: data.usedModel ? "OK" : "PENDING", message: data.text.slice(0, 4000), details: data as never },
  });
}

async function generateSummaryWording(bundle: AnalyticsBundle): Promise<{ text: string; usedModel: boolean; model: string | null; usage: StoredSummary["usage"] }> {
  if (!aiConfigured()) return { text: bundle.templateText, usedModel: false, model: null, usage: null };
  const model = analyticsModelName();
  const chat = await aiChat([
    { role: "system", content: "Ты аналитик пекарни ладно.. Пиши по-русски, 2–4 коротких абзаца для собственника. Используй ТОЛЬКО числа из фактов и уже посчитанного прогноза, ничего не придумывай и не меняй суммы. Дай практические советы по выпечке и закупке на основе рекомендаций системы. Не упоминай сотрудников поимённо и не проси секреты." },
    { role: "user", content: `Составь сводку дня.\n\n${bundle.factsText}\n\nЧерновик:\n${bundle.templateText}` },
  ], { timeoutMs: 25_000, attempts: 1, maxTokens: 1500, model });
  const text = chat.text.trim();
  if (!text) return { text: bundle.templateText, usedModel: false, model, usage: chat.usage };
  await recordAiUsage("analytics-summary", chat.usage);
  return { text: text.slice(0, 4000), usedModel: true, model, usage: chat.usage };
}

/** Сводка дня: сразу расчёт системы, формулировка модели — в фоне. */
export async function daySummary(ctx: AuthCtx): Promise<StoredSummary & { caps: Awaited<ReturnType<typeof analyticsCaps>> }> {
  assertPerm(ctx, "ai.use");
  const today = todayMsk();
  const caps = await analyticsCaps(isDemo());
  const cached = await readSummary(ctx, today);
  if (cached?.usedModel) return { ...cached, caps };
  const bundle = await collectAnalytics(ctx);
  const draft: StoredSummary = cached ?? { text: bundle.templateText, usedModel: false, model: aiConfigured() ? analyticsModelName() : null, usage: null, revenueForecast: bundle.revenueForecast, bake: bundle.bake, at: today };
  if (!cached) await writeSummary(ctx, today, draft);
  const status = await aiStatus(ctx);
  if (status.mode === "model" && !draft.usedModel && caps.summariesUsed < caps.summaryLimit) {
    deferJob(async () => {
      const again = await readSummary(ctx, today);
      if (again?.usedModel) return;
      const cap = await analyticsCaps(isDemo());
      if (cap.summariesUsed >= cap.summaryLimit) return;
      try {
        const w = await generateSummaryWording(bundle);
        await writeSummary(ctx, today, { ...draft, ...w, revenueForecast: bundle.revenueForecast, bake: bundle.bake, at: today });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "";
        console.error("[ai.summary]", msg);
      }
    });
  }
  return { ...draft, caps };
}

export async function refreshDaySummary(ctx: AuthCtx) {
  assertPerm(ctx, "ai.use");
  const status = await aiStatus(ctx);
  const caps = await analyticsCaps(isDemo());
  if (status.mode !== "model") throw badRequest("Модель аналитики не подключена");
  if (caps.summariesUsed >= caps.summaryLimit) throw badRequest(`Лимит сводок на сегодня исчерпан (${caps.summaryLimit}).`);
  const today = todayMsk();
  const bundle = await collectAnalytics(ctx);
  const draft: StoredSummary = { text: bundle.templateText, usedModel: false, model: analyticsModelName(), usage: null, revenueForecast: bundle.revenueForecast, bake: bundle.bake, at: today };
  await writeSummary(ctx, today, draft);
  try {
    const w = await generateSummaryWording(bundle);
    const stored = { ...draft, ...w, revenueForecast: bundle.revenueForecast, bake: bundle.bake, at: today };
    await writeSummary(ctx, today, stored);
    return { ...stored, caps: await analyticsCaps(isDemo()) };
  } catch (e) {
    return { ...draft, caps: await analyticsCaps(isDemo()), error: e instanceof Error ? e.message : "модель недоступна" };
  }
}

export async function askAi(ctx: AuthCtx, question: string) {
  assertPerm(ctx, "ai.use");
  const point = await assignedOutlet(ctx);
  const matched = [...TOOL_INTENTS, ...INTENTS].filter((i) => i.match.test(question));
  const insights: Insight[] = [];
  const denied: string[] = [];
  const tomorrowProduction = isTomorrowProductionQuestion(question);
  let bundle: AnalyticsBundle | null = null;
  let bundleLoaded = false;
  if (tomorrowProduction) {
    // Вопрос о завтрашней выпечке не должен выбирать план выпуска на выходные.
    for (let n = matched.length - 1; n >= 0; n--) if (matched[n].key === "weekend_plan") matched.splice(n, 1);
    if (!can(ctx, "sales.view")) {
      denied.push("Нет доступа к продажам для расчёта выпечки на завтра");
    } else {
      try { bundle = await collectAnalytics(ctx); } catch { bundle = null; }
      bundleLoaded = true;
      const bake = (bundle?.bake ?? []).filter((b) => b.recommendQty > 0).slice(0, 12);
      insights.push({
        intent: "tomorrow_plan", title: "Рекомендации по выпечке на завтра", period: fmtDate(addDays(todayMsk(), 1)),
        source: "Прогноз системы", method: "Прогноз продаж по дням недели с учётом остатков", forecast: true,
        facts: bake.map((b) => ({ label: b.name, value: String(Math.round(b.recommendQty * 10) / 10).replace(".", ",") + " шт — " + b.reason })),
        empty: !bundle || bundle.bake.length === 0,
        href: "/production/forecast",
      });
    }
  }
  for (const i of matched.slice(0, 3)) {
    if (point && COMPANY_ONLY.has(i.key)) { denied.push("этот расчёт ведётся по всей компании и доступен собственнику"); continue; }
    try {
      const ins = await i.run(ctx);
      insights.push({ ...ins, href: ins.href ?? INTENT_HREF[ins.intent] });
    } catch (e) {
      denied.push(e instanceof Error ? e.message : String(e));
    }
  }
  let signalsText = "";
  try {
    const sg = await analystSignals(ctx);
    if (sg.signals.length) signalsText = "Сигналы системы:\n" + sg.signals.map((x) => `- ${x.title}: ${x.detail} (${x.period}; что сделать: ${x.action})`).join("\n");
  } catch { /* сигналы необязательны */ }
  const status = await aiStatus(ctx);
  if (!bundleLoaded) {
    try { bundle = await collectAnalytics(ctx); } catch { bundle = null; }
  }
  let answer: string;
  let usedModel = false;
  let model: string | null = null;
  let usage: { promptTokens: number; completionTokens: number; totalTokens: number } | null = null;
  const insightFacts = insights.map((s) => `${s.title} (${s.period ?? "—"}; источник: ${s.source}; методика: ${s.method}${s.forecast ? "; это прогноз/рекомендация" : ""}):\n${s.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "- данных нет"}`).join("\n\n");
  const facts = [insightFacts, signalsText, bundle ? `Сводка и прогноз системы:\n${bundle.factsText}` : ""].filter(Boolean).join("\n\n");
  const overCap = status.mode === "model" && !!status.caps && status.caps.chatUsed >= status.caps.chatLimit;
  if (status.mode === "model" && facts && !overCap) {
    model = analyticsModelName();
    try {
      const chat = await aiChat([
        { role: "system", content: "Ты помощник управляющего пекарней ладно.. Отвечай по-русски, кратко. Используй ТОЛЬКО факты и уже посчитанный прогноз из сообщения, не придумывай чисел. Указывай период и источник. Прогнозы явно отделяй от фактов. Если данных нет — так и скажи. Не предлагай выполнять платежи или отправку заявок без подтверждения ответственного. Не упоминай сотрудников поимённо. Давай 1–3 конкретных совета и для каждого называй раздел, где видны цифры." },
        { role: "user", content: `Вопрос: ${question}\n\nФакты из ладно. OS:\n${facts}` },
      ], { timeoutMs: 20_000, attempts: 1, maxTokens: 1200, model });
      answer = chat.text;
      usedModel = true;
      usage = chat.usage;
      await recordAiUsage("analytics-chat", chat.usage);
    } catch (e) {
      answer = `Модель недоступна (${e instanceof Error ? e.message : "ошибка"}). Ниже — расчёт системы.`;
    }
  } else if (overCap) {
    answer = `Лимит вопросов к модели на сегодня исчерпан (${status.caps.chatLimit}). Ниже — расчёт системы без новой генерации.`;
    if (insights.length) answer += " " + insights.map((s) => (s.empty ? `${s.title}: данных пока нет.` : `${s.title} (${s.period ?? ""}).`)).join(" ");
    else if (bundle) answer += " " + bundle.templateText;
  } else if (tomorrowProduction && insights.some((s) => s.intent === "tomorrow_plan")) {
    const t = insights.find((s) => s.intent === "tomorrow_plan")!;
    if (t.empty) answer = "Рекомендаций по выпечке на завтра (" + t.period + "): данных пока нет.";
    else if (!t.facts.length) answer = "Дополнительная выпечка на завтра (" + t.period + ") по расчёту не требуется.";
    else answer = "Прогноз на завтра (" + t.period + "), рекомендуется испечь: " +
      t.facts.slice(0, 8).map((f) => f.label + " — " + f.value.replace(/\.+$/, "")).join("; ") +
      ". Подробности — в разделе «Производство → Умный план выпечки».";
    const rest = insights.filter((s) => s !== t);
    if (rest.length) answer += " " + rest.map((s) => (s.empty ? s.title + ": данных пока нет." : s.title + " (" + (s.period ?? "") + ").")).join(" ");
  } else if (insights.length) {
    answer = insights.map((s) => (s.empty ? `${s.title}: данных пока нет.` : `${s.title} (${s.period ?? ""}).`)).join(" ");
  } else if (bundle) {
    answer = bundle.templateText;
  } else if (denied.length) {
    answer = `Недостаточно прав: ${denied.join("; ")}.`;
  } else {
    answer = "Пока я отвечаю на вопросы о прибыли, продажах, маржинальности, себестоимости, закупках, бюджете, вложениях собственников, плане выпуска, прогнозе выручки, доставке, ЭДО, списаниях, опозданиях и нормах команды. Попробуйте один из примеров ниже.";
  }
  if (denied.length && (insights.length || bundle)) answer += ` Часть данных скрыта: ${denied.join("; ")}.`;
  await db.aiQuery.create({ data: { userId: ctx.user.id, question: question.slice(0, 1000), intent: insights.map((i) => i.intent).join(",") || null, answer: answer.slice(0, 4000), usedModel } });
  await audit(ctx, "ai.ask", "ai", null, { summary: `${usedModel ? "Модель" : "Локально"}: ${question.slice(0, 120)}` });
  return { answer, insights, usedModel, mode: status.mode, model, usage, caps: status.caps, forecast: bundle ? { revenue: bundle.revenueForecast, bake: bundle.bake } : null };
}

export async function aiHistory(ctx: AuthCtx) {
  assertPerm(ctx, "ai.use");
  return db.aiQuery.findMany({ where: { userId: ctx.user.id }, orderBy: { createdAt: "desc" }, take: 30 });
}
