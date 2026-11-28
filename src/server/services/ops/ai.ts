import { db } from "../../db";
import { audit } from "../../audit";
import { assertPerm, can, type AuthCtx } from "../../auth/context";
import { forbidden } from "../../errors";
import { loadTxInputs } from "../finance";
import { aiChat, aiConfigured, recordAiUsage } from "../../integrations/others";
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
import { formatRub, toKop } from "@/lib/money";

export interface Fact { label: string; value: string }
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
        source: "План производства, остатки складов, минимальные остатки, открытые заявки", method: "Потребность = расход по плану + минимальный остаток − остаток − уже заказано",
        facts: r.slice(0, 12).map((x) => ({ label: x.name, value: `${(x.recommendMilli / 1000).toLocaleString("ru-RU")} ${x.unit}${x.supplier ? ` · ${x.supplier.name}` : ""}` })), empty: r.length === 0,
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
];

export async function aiStatus(ctx: AuthCtx) {
  assertPerm(ctx, "ai.use");
  // На демо общий ассистент всегда локальный: модель разрешена только для текстов персонального коуча.
  if (isDemo()) return { providerConfigured: false, externalAllowed: false, mode: "local" as const, examples: AI_EXAMPLES };
  const allow = (await getSetting<boolean>("ai.allowExternal")) ?? false;
  return { providerConfigured: aiConfigured(), externalAllowed: allow, mode: aiConfigured() && allow ? "model" as const : "local" as const, examples: AI_EXAMPLES };
}

/**
 * Ответ ассистента. Всегда считает факты на сервере по разрешённым данным; модель (если подключена
 * и разрешена передача данных) только формулирует ответ по этим фактам.
 */
export async function askAi(ctx: AuthCtx, question: string) {
  assertPerm(ctx, "ai.use");
  const matched = INTENTS.filter((i) => i.match.test(question));
  const insights: Insight[] = [];
  const denied: string[] = [];
  for (const i of matched.slice(0, 3)) {
    try {
      insights.push(await i.run(ctx));
    } catch (e) {
      denied.push(e instanceof Error ? e.message : String(e));
    }
  }
  const status = await aiStatus(ctx);
  let answer: string;
  let usedModel = false;
  if (status.mode === "model" && insights.length) {
    const facts = insights.map((s) => `${s.title} (${s.period ?? "—"}; источник: ${s.source}; методика: ${s.method}${s.forecast ? "; это прогноз/рекомендация" : ""}):\n${s.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "- данных нет"}`).join("\n\n");
    try {
      const chat = await aiChat([
        { role: "system", content: "Ты помощник управляющего пекарней ХЛЕБНО. Отвечай по-русски, кратко. Используй ТОЛЬКО факты из сообщения, не придумывай чисел. Указывай период и источник. Прогнозы явно отделяй от фактов. Если данных нет — так и скажи. Не предлагай выполнять платежи или отправку заявок без подтверждения ответственного." },
        { role: "user", content: `Вопрос: ${question}\n\nФакты из ХЛЕБНО OS:\n${facts}` },
      ], { timeoutMs: 15_000, attempts: 1, maxTokens: 600 });
      answer = chat.text;
      usedModel = true;
      await recordAiUsage("assistant", chat.usage);
    } catch (e) {
      answer = `Модель недоступна (${e instanceof Error ? e.message : "ошибка"}). Ниже — расчёт системы.`;
    }
  } else if (insights.length) {
    answer = insights.map((s) => (s.empty ? `${s.title}: данных пока нет.` : `${s.title} (${s.period ?? ""}).`)).join(" ");
  } else if (denied.length) {
    answer = `Недостаточно прав: ${denied.join("; ")}.`;
  } else {
    answer = "Пока я отвечаю на вопросы о прибыли, продажах, маржинальности, себестоимости, закупках, бюджете, вложениях собственников и плане выпуска. Попробуйте один из примеров ниже.";
  }
  if (denied.length && insights.length) answer += ` Часть данных скрыта: ${denied.join("; ")}.`;
  await db.aiQuery.create({ data: { userId: ctx.user.id, question: question.slice(0, 1000), intent: insights.map((i) => i.intent).join(",") || null, answer: answer.slice(0, 4000), usedModel } });
  await audit(ctx, "ai.ask", "ai", null, { summary: `${usedModel ? "Модель" : "Локально"}: ${question.slice(0, 120)}` });
  return { answer, insights, usedModel, mode: status.mode };
}

export async function aiHistory(ctx: AuthCtx) {
  assertPerm(ctx, "ai.use");
  return db.aiQuery.findMany({ where: { userId: ctx.user.id }, orderBy: { createdAt: "desc" }, take: 30 });
}
