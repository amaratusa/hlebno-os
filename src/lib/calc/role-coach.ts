/**
 * Коуч по должностям: каталог показателей, стартовые нормы, карточка анализа сотрудника и задачи смены.
 * Всё считает код. Модель (если подключена) только пересказывает готовый текст.
 *
 * Продавец (он же бариста), пекарь и управляющий — в первую очередь, они сильнее всего влияют на выручку.
 * Стартовые нормы — честно помеченные ориентиры: руководитель меняет их в «Мотивации»,
 * а когда по должности накопится база смен, система подстраивает их по фактам.
 */

export type CoachRole = "SELLER" | "BAKER" | "OUTLET_MANAGER";
export const COACH_ROLES: CoachRole[] = ["SELLER", "BAKER", "OUTLET_MANAGER"];
export const COACH_ROLE_LABELS: Record<CoachRole, string> = { SELLER: "Продавец-бариста", BAKER: "Пекарь", OUTLET_MANAGER: "Управляющий" };
export const isCoachRole = (r: string | null | undefined): r is CoachRole => !!r && (COACH_ROLES as string[]).includes(r);

export type MetricUnit = "rub" | "pct" | "num" | "score";

export interface RoleMetricDef {
  key: string;
  role: CoachRole;
  label: string;
  unit: MetricUnit;
  /** true — чем меньше, тем лучше. */
  down: boolean;
  /** Стартовая норма в единицах показа (₽, %, шт, балл). */
  start: number;
  /** Шаг округления нормы и цели. */
  step: number;
  /** Минимум наблюдений за период, чтобы делать выводы. */
  minN: number;
  /** Минимум наблюдений за один день, чтобы засчитать задачу. */
  minDayN: number;
  /** Можно ли поставить задачу смены по показателю. */
  task: boolean;
  /** Что делать, если показатель ниже нормы. */
  advice: string;
  source: string;
  href: string;
}

const ON_TIME_ADVICE = "Приходите за 5–10 минут до начала смены и отмечайте приход сразу: так смена начинается спокойно, а опоздания не съедают час пик.";

export const ROLE_METRIC_DEFS: RoleMetricDef[] = [
  // Продавец-бариста: выручка складывается из чека, допродажи и гостя.
  { key: "seller.avg_check", role: "SELLER", label: "Средний чек", unit: "rub", down: false, start: 450, step: 10, minN: 20, minDayN: 8, task: true, advice: "Предлагайте второй товар к основному: к хлебу — выпечку, к кофе — круассан. Одна фраза на каждом чеке поднимает средний чек.", source: "Касса: чеки продавца", href: "/earnings" },
  { key: "seller.attach", role: "SELLER", label: "Выпечка к напитку", unit: "pct", down: false, start: 30, step: 1, minN: 10, minDayN: 4, task: true, advice: "Каждому, кто берёт кофе или чай, предлагайте выпечку с витрины: «Возьмёте круассан к капучино?»", source: "Касса: чеки с напитком и выпечкой", href: "/earnings" },
  { key: "seller.items", role: "SELLER", label: "Позиций в чеке", unit: "num", down: false, start: 1.6, step: 0.1, minN: 20, minDayN: 8, task: true, advice: "Держите ходовые товары у кассы и называйте новинку дня — так в чеке становится больше позиций.", source: "Касса: строки чеков", href: "/earnings" },
  { key: "seller.returns", role: "SELLER", label: "Возвраты", unit: "pct", down: true, start: 1.5, step: 0.1, minN: 30, minDayN: 10, task: false, advice: "Проверяйте позиции и сдачу до пробития чека, уточняйте заказ вслух — возвратов станет меньше.", source: "Касса: чеки возврата", href: "/sales" },
  { key: "seller.discount", role: "SELLER", label: "Скидки от суммы", unit: "pct", down: true, start: 3, step: 0.5, minN: 20, minDayN: 8, task: false, advice: "Давайте скидку только по правилам акции и карте гостя — лишние скидки съедают выручку.", source: "Касса: скидки в строках чеков", href: "/sales" },
  { key: "seller.rating", role: "SELLER", label: "Оценка гостей", unit: "score", down: false, start: 4.6, step: 0.1, minN: 5, minDayN: 2, task: false, advice: "Здоровайтесь первым, называйте сумму и благодарите за покупку — оценки на экране покупателя растут.", source: "Экран покупателя: оценки покупки", href: "/earnings" },
  { key: "seller.on_time", role: "SELLER", label: "Приход вовремя", unit: "pct", down: false, start: 95, step: 1, minN: 3, minDayN: 1, task: false, advice: ON_TIME_ADVICE, source: "График смен: отметка прихода", href: "/staff/schedule" },
  // Пекарь: выпуск по плану без брака и вовремя — это витрина и выручка.
  { key: "baker.plan", role: "BAKER", label: "Выход к плану", unit: "pct", down: false, start: 100, step: 1, minN: 3, minDayN: 1, task: true, advice: "Сверяйте закладку с техкартой и взвешивайте тесто перед формовкой — так выход сходится с планом.", source: "Производство: план и факт выполненных партий", href: "/production" },
  { key: "baker.defect", role: "BAKER", label: "Брак", unit: "pct", down: true, start: 2, step: 0.5, minN: 3, minDayN: 1, task: true, advice: "Следите за расстойкой и температурой печи по таймеру; брак записывайте сразу с причиной — по ней видно, где теряем.", source: "Производство: брак в выполненных партиях", href: "/production" },
  { key: "baker.clean", role: "BAKER", label: "Чистые партии", unit: "pct", down: false, start: 90, step: 1, minN: 3, minDayN: 1, task: true, advice: "Чистая партия — без брака и с полным выходом. Начинайте с проверенных техкарт, сложные изделия — когда печь стабильна.", source: "Производство: партии без брака и с выходом ≥ плана", href: "/production" },
  { key: "baker.timely", role: "BAKER", label: "Партии в срок", unit: "pct", down: false, start: 95, step: 1, minN: 3, minDayN: 1, task: true, advice: "Закрывайте задание производства в день выпуска: витрина и остатки на кассе должны видеть готовый товар вовремя.", source: "Производство: задания, закрытые в день выпуска", href: "/production" },
  { key: "baker.on_time", role: "BAKER", label: "Приход вовремя", unit: "pct", down: false, start: 95, step: 1, minN: 3, minDayN: 1, task: false, advice: ON_TIME_ADVICE, source: "График смен: отметка прихода", href: "/staff/schedule" },
  // Управляющий: точка в целом.
  { key: "manager.revenue_plan", role: "OUTLET_MANAGER", label: "Выручка к прогнозу", unit: "pct", down: false, start: 100, step: 1, minN: 5, minDayN: 1, task: true, advice: "В тихие часы выносите дегустацию и новинку, в пик ставьте второго человека на кассу — выручка точки догоняет прогноз.", source: "Продажи точки и прогноз по тем же дням недели (8 недель)", href: "/sales" },
  { key: "manager.avg_check", role: "OUTLET_MANAGER", label: "Средний чек точки", unit: "rub", down: false, start: 450, step: 10, minN: 50, minDayN: 15, task: true, advice: "Проведите с продавцами 5 минут перед сменой: какую допродажу предлагаем сегодня и почему.", source: "Продажи точки", href: "/sales" },
  { key: "manager.writeoff", role: "OUTLET_MANAGER", label: "Списания от выручки", unit: "pct", down: true, start: 3, step: 0.5, minN: 5, minDayN: 1, task: true, advice: "Сверьте выпуск с прогнозом выпечки, уценяйте товар с истекающим сроком заранее и ставьте его в цели продавцов.", source: "Акты списания точки и продажи", href: "/warehouse/write-offs" },
  { key: "manager.team_goals", role: "OUTLET_MANAGER", label: "Цели команды выполнены", unit: "pct", down: false, start: 50, step: 5, minN: 5, minDayN: 2, task: false, advice: "Разберите с продавцами цели коуча в начале смены и напомните о них в пересменку.", source: "Цели коуча продавцов точки", href: "/motivation" },
  { key: "manager.team_on_time", role: "OUTLET_MANAGER", label: "Команда приходит вовремя", unit: "pct", down: false, start: 90, step: 1, minN: 5, minDayN: 1, task: true, advice: "Проверьте график на завтра и поговорите с теми, кто опаздывает чаще других (имена — в «Мотивации»).", source: "График смен точки: отметки прихода", href: "/staff/schedule" },
  { key: "manager.on_time", role: "OUTLET_MANAGER", label: "Приход вовремя (свой)", unit: "pct", down: false, start: 95, step: 1, minN: 3, minDayN: 1, task: false, advice: ON_TIME_ADVICE, source: "График смен: отметка прихода", href: "/staff/schedule" },
];

export const metricDef = (key: string) => ROLE_METRIC_DEFS.find((m) => m.key === key);
export const metricsOfRole = (role: CoachRole) => ROLE_METRIC_DEFS.filter((m) => m.role === role);

/** Наблюдение за день: по каждому показателю числитель, знаменатель и число наблюдений (чеков, партий, смен). */
export interface DayObs { date: string; m: Record<string, [num: number, den: number, n: number]> }

export interface Agg { value: number | null; n: number }

/** Значение показателя по набору дней: Σчислитель / Σзнаменатель (для % — ×100). */
export function aggregate(def: Pick<RoleMetricDef, "key" | "unit">, days: DayObs[]): Agg {
  let num = 0, den = 0, n = 0;
  for (const d of days) {
    const t = d.m[def.key];
    if (!t) continue;
    num += t[0]; den += t[1]; n += t[2];
  }
  if (den <= 0) return { value: null, n };
  const v = num / den;
  return { value: def.unit === "pct" ? v * 100 : v, n };
}

export const roundStep = (v: number, step: number) => Math.round(Math.round(v / step) * step * 1000) / 1000;

export type NormSource = "manual" | "tuned" | "start";
export interface NormInfo { value: number; source: NormSource; start: number; tuned: number | null; note: string }

/**
 * Норма показателя: заданная руководителем → подстроенная по фактам должности (когда база накоплена и включена подстройка) → стартовая.
 * Подстройка — чуть лучше обычного уровня должности (+3% или −3% для «меньше — лучше»).
 */
export function resolveNorm(def: RoleMetricDef, a: { manual?: number | null; autoTune: boolean; team: Agg; teamShifts: number; tuneMinShifts: number; teamPeople?: number }): NormInfo {
  let tuned: number | null = null;
  // Дисциплина (приход вовремя) — правило, а не среднее: её не подстраиваем.
  const fixed = def.key.endsWith("on_time");
  // Один человек в должности — подстройка по нему самому бессмысленна: ждём хотя бы двоих.
  const people = a.teamPeople ?? 2;
  if (!fixed && people >= 2 && a.team.value !== null && a.teamShifts >= a.tuneMinShifts && a.team.n >= def.minN) {
    const raw = def.down ? a.team.value * 0.97 : a.team.value * 1.03;
    const capped = def.unit === "pct" && def.key !== "manager.revenue_plan" ? Math.min(100, raw) : raw;
    // Для «меньше — лучше» норма не опускается до нуля: минимум — один шаг.
    tuned = def.down ? Math.max(def.step, roundStep(capped, def.step)) : roundStep(capped, def.step);
  }
  if (a.manual != null && Number.isFinite(a.manual)) return { value: a.manual, source: "manual", start: def.start, tuned, note: "Норма задана руководителем" };
  if (a.autoTune && tuned !== null) return { value: tuned, source: "tuned", start: def.start, tuned, note: `Подстроена по фактам должности: ${a.teamShifts} смен` };
  const need = Math.max(0, a.tuneMinShifts - a.teamShifts);
  const note = !a.autoTune ? "Стартовое значение"
    : fixed ? "Правило дисциплины: не подстраивается, меняет руководитель"
    : people < 2 ? "Стартовое значение. Подстроим по фактам, когда в должности будет хотя бы двое сотрудников"
    : need > 0 ? `Стартовое значение. Подстроим по фактам, когда наберётся ещё ${need} смен должности`
    : "Стартовое значение: данных по показателю пока мало";
  return { value: def.start, source: "start", start: def.start, tuned, note };
}

export type MetricStatus = "good" | "near" | "below" | "nodata";

export function statusOf(def: RoleMetricDef, fact: number | null, n: number, norm: number): MetricStatus {
  if (fact === null || n < def.minN) return "nodata";
  if (def.down) {
    if (fact <= norm) return "good";
    return fact <= norm * 1.2 + def.step ? "near" : "below";
  }
  if (fact >= norm) return "good";
  return fact >= norm * 0.95 ? "near" : "below";
}

/** Насколько показатель лучше (+) или хуже (−) нормы, в долях нормы. */
export function gapOf(def: RoleMetricDef, fact: number | null, norm: number): number | null {
  if (fact === null || !norm) return null;
  return def.down ? (norm - fact) / norm : (fact - norm) / norm;
}

export function fmtMetric(unit: MetricUnit, v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  if (unit === "rub") return `${Math.round(v).toLocaleString("ru-RU")} ₽`;
  if (unit === "pct") return `${(Math.round(v * 10) / 10).toLocaleString("ru-RU")}%`;
  if (unit === "score") return (Math.round(v * 100) / 100).toLocaleString("ru-RU");
  return (Math.round(v * 100) / 100).toLocaleString("ru-RU");
}

export interface MetricRow {
  key: string; label: string; unit: MetricUnit; down: boolean;
  fact: number | null; n: number;
  norm: NormInfo;
  status: MetricStatus;
  gap: number | null;
  trend: { prev: number | null; cur: number | null; dir: "up" | "down" | "flat" | null };
  /** Ориентир коллег той же должности — только когда база накоплена. */
  peer: number | null;
  source: string; href: string;
}

export interface PeerState { enabled: boolean; have: number; need: number; note: string }

export interface RoleCard {
  role: CoachRole;
  roleLabel: string;
  periodFrom: string; periodTo: string;
  shifts: number;
  metrics: MetricRow[];
  strengths: string[];
  weaknesses: string[];
  focus: { key: string; label: string; advice: string } | null;
  plan: string[];
  peer: PeerState;
  /** Есть ли хоть одна стартовая (не подстроенная и не заданная) норма. */
  startNorms: boolean;
}

export interface CardInput {
  role: CoachRole;
  own: DayObs[];
  /** Наблюдения других сотрудников той же должности (для подстройки и сравнения). */
  peers: DayObs[];
  /** Смен должности всего (свои + коллег) — для порогов. */
  roleShifts: number;
  /** Смен коллег (без своих). */
  peerShifts: number;
  periodFrom: string; periodTo: string;
  manual: Record<string, number | null | undefined>;
  autoTune: boolean;
  peerMinShifts: number;
}

/** Подстройка норм — с половины порога сравнения (но не меньше 10 смен). */
export const tuneMinShifts = (peerMinShifts: number) => Math.max(10, Math.ceil(peerMinShifts / 2));

export function buildRoleCard(i: CardInput): RoleCard {
  const defs = metricsOfRole(i.role);
  const mid = addDaysIso(i.periodTo, -13);
  const peerOn = i.peerShifts > 0 && i.roleShifts >= i.peerMinShifts;
  const team = [...i.own, ...i.peers];
  const rows: MetricRow[] = defs.map((def) => {
    const own = aggregate(def, i.own);
    const norm = resolveNorm(def, { manual: i.manual[def.key], autoTune: i.autoTune, team: aggregate(def, team), teamShifts: i.roleShifts, tuneMinShifts: tuneMinShifts(i.peerMinShifts), teamPeople: i.peerShifts > 0 ? 2 : 1 });
    const cur = aggregate(def, i.own.filter((d) => d.date >= mid));
    const prev = aggregate(def, i.own.filter((d) => d.date < mid));
    const curV = cur.n >= Math.max(1, Math.ceil(def.minN / 2)) ? cur.value : null;
    const prevV = prev.n >= Math.max(1, Math.ceil(def.minN / 2)) ? prev.value : null;
    let dir: MetricRow["trend"]["dir"] = null;
    if (curV !== null && prevV !== null) {
      const ch = prevV ? (curV - prevV) / Math.abs(prevV) : 0;
      const better = def.down ? -ch : ch;
      dir = Math.abs(ch) < 0.03 ? "flat" : better > 0 ? "up" : "down";
    }
    const peerAgg = peerOn ? aggregate(def, i.peers) : { value: null, n: 0 };
    return {
      key: def.key, label: def.label, unit: def.unit, down: def.down,
      fact: own.value, n: own.n, norm, status: statusOf(def, own.value, own.n, norm.value), gap: gapOf(def, own.value, norm.value),
      trend: { prev: prevV, cur: curV, dir },
      peer: peerOn && peerAgg.n >= def.minN ? peerAgg.value : null,
      source: def.source, href: def.href,
    };
  });
  const judged = rows.filter((r) => r.status !== "nodata" && r.gap !== null);
  const strengths = judged.filter((r) => r.status === "good").sort((a, b) => (b.gap ?? 0) - (a.gap ?? 0)).slice(0, 3)
    .map((r) => `${r.label}: ${fmtMetric(r.unit, r.fact)} при норме ${fmtMetric(r.unit, r.norm.value)}${r.trend.dir === "up" ? ", и растёт" : ""}`);
  const weakRows = judged.filter((r) => r.status !== "good").sort((a, b) => (a.gap ?? 0) - (b.gap ?? 0));
  const weaknesses = weakRows.slice(0, 3).map((r) => `${r.label}: ${fmtMetric(r.unit, r.fact)} при норме ${fmtMetric(r.unit, r.norm.value)}${r.trend.dir === "down" ? ", и снижается" : r.trend.dir === "up" ? ", но уже растёт" : ""}`);
  const focusRow = weakRows[0] ?? null;
  const focusDef = focusRow ? metricDef(focusRow.key)! : null;
  const plan: string[] = [];
  if (focusRow && focusDef) {
    plan.push(`Главное на ближайшие смены — ${focusDef.label.toLowerCase()}: с ${fmtMetric(focusRow.unit, focusRow.fact)} до ${fmtMetric(focusRow.unit, focusRow.norm.value)}. ${focusDef.advice}`);
    const second = weakRows[1];
    if (second) plan.push(`Дальше — ${second.label.toLowerCase()}: ${metricDef(second.key)!.advice}`);
  }
  const best = judged.filter((r) => r.status === "good").sort((a, b) => (b.gap ?? 0) - (a.gap ?? 0))[0];
  if (best) plan.push(`Сильная сторона — ${best.label.toLowerCase()}. Держите уровень${i.role === "SELLER" ? " и делитесь приёмами с новыми коллегами" : ""}.`);
  const nodata = rows.filter((r) => r.status === "nodata").map((r) => r.label.toLowerCase());
  if (nodata.length) plan.push(`Пока мало данных: ${nodata.join(", ")}. Выводы появятся после нескольких смен.`);
  if (!plan.length) plan.push("Данных пока мало. Отработайте несколько смен с отметкой прихода — коуч начнёт разбор.");
  const have = i.roleShifts;
  const peer: PeerState = {
    enabled: peerOn, have, need: i.peerMinShifts,
    note: peerOn ? "Сравнение с коллегами той же должности включено" : i.peerShifts === 0 ? `Сравнение с коллегами появится, когда в должности будет больше одного сотрудника и наберётся ${i.peerMinShifts} смен` : `Накапливаем базу: ${have} из ${i.peerMinShifts} смен должности. Сравнение с коллегами пока скрыто`,
  };
  return {
    role: i.role, roleLabel: COACH_ROLE_LABELS[i.role], periodFrom: i.periodFrom, periodTo: i.periodTo,
    shifts: new Set(i.own.map((d) => d.date)).size, metrics: rows, strengths, weaknesses,
    focus: focusRow && focusDef ? { key: focusRow.key, label: focusDef.label, advice: focusDef.advice } : null,
    plan, peer, startNorms: rows.some((r) => r.norm.source === "start"),
  };
}

// ───────────── Задачи смены по должности ─────────────

export interface RoleTaskDraft { metric: string; title: string; target: number; reason: string; rewardKop: number }

const TASK_TITLES: Record<string, (t: string) => string> = {
  "seller.avg_check": (t) => `Средний чек за смену не ниже ${t}`,
  "seller.attach": (t) => `Выпечка к напитку — в ${t} чеков с напитком`,
  "seller.items": (t) => `${t} позиции в чеке в среднем`,
  "baker.plan": (t) => `Выход по партиям дня не ниже ${t} от плана`,
  "baker.defect": (t) => `Брак по партиям дня не выше ${t}`,
  "baker.clean": (t) => `Чистые партии (без брака, полный выход) — не меньше ${t}`,
  "baker.timely": (t) => `Закрыть задания производства в день выпуска — не меньше ${t}`,
  "manager.revenue_plan": (t) => `Выручка точки за день — не меньше ${t} прогноза`,
  "manager.avg_check": (t) => `Средний чек точки за день не ниже ${t}`,
  "manager.writeoff": (t) => `Списания за день — не больше ${t} от выручки`,
  "manager.team_on_time": (t) => `Команда приходит вовремя — не меньше ${t} смен`,
};

/**
 * 1–3 задачи на день: по самым слабым показателям — шаг к норме (половина разрыва, но не меньше шага);
 * если всё в норме или данных мало — удержать норму по главному показателю должности.
 */
export function roleTaskDrafts(card: RoleCard, a: { max: number; rewardKop: number }): RoleTaskDraft[] {
  const out: RoleTaskDraft[] = [];
  const taskable = card.metrics.filter((r) => metricDef(r.key)?.task);
  const weak = taskable.filter((r) => r.status === "below" || r.status === "near").sort((x, y) => (x.gap ?? 0) - (y.gap ?? 0));
  for (const r of weak) {
    if (out.length >= a.max) break;
    const def = metricDef(r.key)!;
    const fact = r.fact ?? r.norm.value;
    const half = Math.abs(r.norm.value - fact) / 2;
    const stepTo = Math.max(def.step, half);
    const target = roundStep(def.down ? Math.max(r.norm.value, fact - stepTo) : Math.min(r.norm.value, fact + stepTo), def.step);
    out.push({ metric: r.key, title: (TASK_TITLES[r.key] ?? ((t) => `${def.label}: ${t}`))(fmtMetric(r.unit, target)), target, reason: `Сейчас ${fmtMetric(r.unit, r.fact)} при норме ${fmtMetric(r.unit, r.norm.value)} (${normSourceLabel(r.norm.source)}). Шаг к норме.`, rewardKop: a.rewardKop });
  }
  if (!out.length && taskable[0]) {
    const r = taskable[0];
    const def = metricDef(r.key)!;
    out.push({ metric: r.key, title: (TASK_TITLES[r.key] ?? ((t) => `${def.label}: ${t}`))(fmtMetric(r.unit, r.norm.value)), target: r.norm.value, reason: r.status === "nodata" ? `Данных пока мало — ориентир по ${normSourceLabel(r.norm.source)} норме.` : "Показатель в норме — удержать уровень.", rewardKop: a.rewardKop });
  }
  return out;
}

export function normSourceLabel(s: NormSource) {
  return s === "manual" ? "заданной" : s === "tuned" ? "подстроенной" : "стартовой";
}

/** Выполнена ли задача по наблюдению за её день. */
export function roleTaskProgress(metric: string, target: number, day: DayObs | null): { value: number | null; done: boolean; enough: boolean; label: string } {
  const def = metricDef(metric);
  if (!def) return { value: null, done: false, enough: false, label: "показатель не найден" };
  const agg = day ? aggregate(def, [day]) : { value: null, n: 0 };
  const enough = agg.value !== null && agg.n >= def.minDayN;
  const done = enough && (def.down ? agg.value! <= target : agg.value! >= target);
  return { value: agg.value, done, enough, label: agg.value === null ? "данных за день нет" : `${fmtMetric(def.unit, agg.value)} при цели ${fmtMetric(def.unit, target)}${enough ? "" : " (мало данных за день)"}` };
}

function addDaysIso(d: string, n: number) {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
