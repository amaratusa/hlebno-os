/**
 * Слабые места кассира по чекам: показатели по частям дня и дням недели в сравнении с собой и с коллегами точки,
 * ранжирование по ожидаемому эффекту в деньгах, достижимый шаг, прогресс по сменам. Все числа считает код, ИИ их только пересказывает.
 */
import type { GoalDraft, ShiftStat, WindowKey, WindowQuality } from "./earnings";

const WINDOW_LIST: WindowKey[] = ["morning", "day", "evening"];
export const SPOT_WINDOW_ADV: Record<WindowKey, string> = { morning: "Утром", day: "Днём", evening: "Вечером" };
const WINDOW_LOWER: Record<WindowKey, string> = { morning: "утром (до 11:00)", day: "днём (11–16)", evening: "вечером (после 16:00)" };
const WEEKDAYS_LOC = ["понедельникам", "вторникам", "средам", "четвергам", "пятницам", "субботам", "воскресеньям"];

export type SpotMetric = "ITEMS" | "ATTACH" | "AVG_CHECK" | "CAT_SHARE" | "RPH" | "RETURNS" | "DISCOUNT";
export const SPOT_METRICS: SpotMetric[] = ["ITEMS", "ATTACH", "AVG_CHECK", "CAT_SHARE", "RPH", "RETURNS", "DISCOUNT"];

interface MetricMeta {
  label: string;
  /** true — чем меньше, тем лучше. */
  down: boolean;
  /** Масштаб хранения цели: значение × scale — целое число (сотые, б.п., копейки). */
  scale: number;
  /** Шаг округления цели и минимальный шаг в единицах значения. */
  step: number;
  /** Минимум наблюдений (чеков или чеков с напитком) у кассира и у коллег, чтобы сравнивать. */
  minOwn: number;
  minPeers: number;
  /** Минимум наблюдений в одной смене, чтобы смена попала в разброс. */
  minShift: number;
}

export const SPOT_META: Record<SpotMetric, MetricMeta> = {
  ITEMS: { label: "Позиций в чеке", down: false, scale: 100, step: 0.1, minOwn: 30, minPeers: 60, minShift: 3 },
  ATTACH: { label: "Выпечка к напитку", down: false, scale: 10_000, step: 0.05, minOwn: 15, minPeers: 30, minShift: 2 },
  AVG_CHECK: { label: "Средний чек", down: false, scale: 100, step: 5, minOwn: 30, minPeers: 60, minShift: 3 },
  CAT_SHARE: { label: "Доля выпечки и кондитерских", down: false, scale: 10_000, step: 0.02, minOwn: 30, minPeers: 60, minShift: 3 },
  RPH: { label: "Чеков в час", down: false, scale: 100, step: 0.5, minOwn: 30, minPeers: 60, minShift: 3 },
  RETURNS: { label: "Возвраты", down: true, scale: 10_000, step: 0.005, minOwn: 60, minPeers: 120, minShift: 3 },
  DISCOUNT: { label: "Скидки", down: true, scale: 10_000, step: 0.005, minOwn: 40, minPeers: 80, minShift: 3 },
};

export const spotKey = (metric: string, window: string) => `${metric}:${window}`;

const sum = <K extends keyof WindowQuality>(stats: ShiftStat[], w: WindowKey, k: K) => stats.reduce((a, s) => a + (s.data.q?.[w]?.[k] ?? 0), 0);

function weekdayOf(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}
function quantileOf(xs: number[], q: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** Значение показателя по набору смен и число наблюдений (чеков или чеков с напитком). */
export function spotValue(metric: SpotMetric, stats: ShiftStat[], w: WindowKey): { value: number; n: number } | null {
  const n = sum(stats, w, "n");
  const ratio = (a: number, b: number, base: number) => (b > 0 ? { value: a / b, n: base } : null);
  switch (metric) {
    case "ITEMS": return ratio(sum(stats, w, "items"), n, n);
    case "ATTACH": { const d = sum(stats, w, "drinkN"); return ratio(sum(stats, w, "attN"), d, d); }
    case "AVG_CHECK": return ratio(sum(stats, w, "rev"), n, n);
    case "CAT_SHARE": return ratio(sum(stats, w, "tcRev"), sum(stats, w, "rev"), n);
    case "RPH": return ratio(n, sum(stats, w, "hrs"), n);
    case "RETURNS": return ratio(sum(stats, w, "ret"), n, n);
    case "DISCOUNT": return ratio(sum(stats, w, "disc"), sum(stats, w, "gross"), n);
  }
}

/** Значения показателя по каждой смене (смены, где наблюдений достаточно). */
export function spotPerShift(metric: SpotMetric, stats: ShiftStat[], w: WindowKey): number[] {
  const out: number[] = [];
  const min = SPOT_META[metric].minShift;
  for (const s of stats) {
    const v = spotValue(metric, [s], w);
    if (v && v.n >= min) out.push(v.value);
  }
  return out;
}

export interface SpotCandidate {
  key: string;
  metric: SpotMetric;
  window: WindowKey;
  /** Где нашли разрыв: во все дни или в этот день недели. */
  scope: "all" | "weekday";
  mine: number;
  peer: number;
  /** Верхняя граница достижимой цели: 75-й перцентиль смен коллег (для «меньше — лучше» — 25-й). */
  ceiling: number;
  target: number;
  /** Ожидаемый эффект за смену в этом окне, копейки. */
  effectKop: number;
  rewardKop: number;
  nOwn: number;
  nPeer: number;
  /** Свой уровень в этот день недели против своего среднего — для пояснения. */
  weekdayDrop: { wd: number; weekdayValue: number; overall: number } | null;
}

export interface CandidateInput {
  own: ShiftStat[];
  peers: ShiftStat[];
  date: string;
  /** Доля маржи от выручки для оценки денег. */
  marginBp?: number;
  /** Доля ожидаемого эффекта, которую коуч отдаёт кассиру наградой. */
  rewardShareBp?: number;
  minBonusKop: number;
  maxBonusKop: number;
}

const roundStep = (x: number, step: number, up: boolean) => (up ? Math.ceil(x / step - 1e-9) : Math.floor(x / step + 1e-9)) * step;

const fix = (x: number) => Math.round(x * 1e6) / 1e6;

/**
 * Достижимая цель: половина разрыва, но не меньше одного шага и не выше 75-го перцентиля смен коллег
 * (для «меньше — лучше» — не ниже 25-го). Если даже минимальный шаг выходит за границу — цели нет.
 */
export function stepTarget(metric: SpotMetric, mine: number, peer: number, ceiling: number): number | null {
  const step = SPOT_META[metric].step;
  if (!SPOT_META[metric].down) {
    const minT = fix((Math.floor(mine / step + 1e-9) + 1) * step);
    const want = mine + Math.max(step, (peer - mine) * 0.5);
    let t = fix(Math.floor(Math.min(want, ceiling) / step + 1e-9) * step);
    if (t <= mine + 1e-9) t = minT;
    return t <= ceiling + 1e-9 ? t : null;
  }
  const maxT = fix((Math.ceil(mine / step - 1e-9) - 1) * step);
  const want = mine - Math.max(step, (mine - peer) * 0.5);
  let t = fix(Math.ceil(Math.max(want, ceiling) / step - 1e-9) * step);
  if (t >= mine - 1e-9) t = maxT;
  return t >= ceiling - 1e-9 && t >= 0 ? t : null;
}

function effectOf(metric: SpotMetric, gap: number, own: ShiftStat[], w: WindowKey, margin: number): number {
  const withData = own.filter((s) => (s.data.q?.[w]?.n ?? 0) > 0);
  const shifts = Math.max(1, withData.length);
  const n = sum(own, w, "n") / shifts;
  const rev = sum(own, w, "rev") / shifts;
  const items = sum(own, w, "items") / shifts;
  const hrs = sum(own, w, "hrs") / shifts;
  const gross = sum(own, w, "gross") / shifts;
  const avgCheck = n > 0 ? rev / n : 0;
  const itemPrice = items > 0 ? rev / items : 0;
  const drinkPerShift = sum(own, w, "drinkN") / shifts;
  switch (metric) {
    case "ITEMS": return gap * n * itemPrice * margin;
    case "ATTACH": return gap * drinkPerShift * itemPrice * margin;
    case "AVG_CHECK": return gap * n * margin * 0.8;
    case "CAT_SHARE": return gap * rev * margin * 0.5;
    case "RPH": return gap * hrs * avgCheck * margin * 0.5;
    case "RETURNS": return gap * n * avgCheck;
    case "DISCOUNT": return gap * gross;
  }
}

/**
 * Слабые места кассира, от самых дорогих. Сравнение с коллегами точки в тех же частях дня и со своей историей в этот день недели.
 * Эффект = разрыв × поток чеков × маржа. Слишком мало чеков — показатель не сравниваем.
 */
export function weakSpotCandidates(i: CandidateInput): SpotCandidate[] {
  const margin = (i.marginBp ?? 4500) / 10_000;
  const rewardShare = (i.rewardShareBp ?? 5000) / 10_000;
  const wd = weekdayOf(i.date);
  const own = i.own.filter((s) => s.date < i.date && s.data.q);
  const peers = i.peers.filter((s) => s.date < i.date && s.data.q);
  const out: SpotCandidate[] = [];
  for (const metric of SPOT_METRICS) {
    const meta = SPOT_META[metric];
    for (const w of WINDOW_LIST) {
      const best: SpotCandidate[] = [];
      for (const scope of ["all", "weekday"] as const) {
        const o = scope === "all" ? own : own.filter((s) => weekdayOf(s.date) === wd);
        const pAll = scope === "all" ? peers : peers.filter((s) => weekdayOf(s.date) === wd);
        // В день недели коллег может быть мало — тогда берём их общий уровень.
        const p = scope === "weekday" && pAll.length < 6 ? peers : pAll;
        if (scope === "weekday" && o.length < 3) continue;
        const mine = spotValue(metric, o, w), peer = spotValue(metric, p, w);
        if (!mine || !peer || mine.n < (scope === "all" ? meta.minOwn : Math.ceil(meta.minOwn / 3)) || peer.n < meta.minPeers) continue;
        const gap = meta.down ? mine.value - peer.value : peer.value - mine.value;
        // Заметный разрыв: от 6% (для «меньше — лучше» — на четверть выше коллег и не меньше шага).
        const rel = peer.value > 0 ? gap / peer.value : 0;
        if (meta.down ? !(rel >= 0.25 && gap >= meta.step) : !(rel >= 0.06 && gap >= meta.step * 0.5)) continue;
        const perShiftPeers = spotPerShift(metric, p, w);
        const ceiling = perShiftPeers.length >= 5 ? quantileOf(perShiftPeers, meta.down ? 0.25 : 0.75) : peer.value;
        const target = stepTarget(metric, mine.value, peer.value, ceiling);
        if (target == null) continue;
        const effect = Math.round(effectOf(metric, Math.abs(gap), o.length ? o : own, w, margin));
        if (effect < 10_000) continue;
        const overallMine = spotValue(metric, own, w);
        const wdMine = scope === "all" ? spotValue(metric, own.filter((s) => weekdayOf(s.date) === wd), w) : mine;
        const drop = overallMine && wdMine && wdMine.n >= Math.ceil(meta.minOwn / 3) && (meta.down ? wdMine.value > overallMine.value * 1.08 : wdMine.value < overallMine.value * 0.92)
          ? { wd, weekdayValue: wdMine.value, overall: overallMine.value } : null;
        best.push({
          key: spotKey(metric, w), metric, window: w, scope, mine: mine.value, peer: peer.value, ceiling, target, effectKop: effect,
          rewardKop: 0, nOwn: mine.n, nPeer: peer.n, weekdayDrop: drop,
        });
      }
      const pick = best.sort((a, b) => b.effectKop - a.effectKop)[0];
      if (pick) {
        const raw = Math.round(pick.effectKop * rewardShare);
        pick.rewardKop = Math.round(Math.min(Math.max(raw, i.minBonusKop), Math.max(i.minBonusKop, i.maxBonusKop)) / 1000) * 1000;
        out.push(pick);
      }
    }
  }
  return out.sort((a, b) => b.effectKop - a.effectKop || a.key.localeCompare(b.key));
}

// ───────────── Подписи и цель ─────────────

const rub = (kop: number) => `${Math.round(kop / 100).toLocaleString("ru-RU")} ₽`;
const num1 = (x: number) => x.toLocaleString("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Значение показателя в читаемом виде. */
export function formatSpot(metric: SpotMetric, v: number): string {
  switch (metric) {
    case "ITEMS": return `${(Math.round(v * 10) / 10).toLocaleString("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
    case "RPH": return num1(v);
    case "AVG_CHECK": return rub(v);
    case "RETURNS": case "DISCOUNT": return `${(Math.round(v * 1000) / 10).toLocaleString("ru-RU", { maximumFractionDigits: 1 })}%`;
    default: return pct(v);
  }
}

function posNoun(v: number) {
  const x = Math.round(v * 10) / 10;
  return x === 1 ? "позиция" : "позиции";
}

/** Формулировка цели смены по слабому месту: что сделать, до какого значения и сколько заработать. */
export function spotGoalDraft(c: SpotCandidate, wdIdx: number): GoalDraft {
  const adv = SPOT_WINDOW_ADV[c.window];
  const t = formatSpot(c.metric, c.target);
  let title: string;
  switch (c.metric) {
    case "ITEMS": title = `${adv} предложите к основному товару ещё один: цель — ${t} ${posNoun(c.target)} в чеке`; break;
    case "ATTACH": title = `${adv} предложите выпечку к каждому напитку: цель — выпечка в ${t} чеков с напитком`; break;
    case "AVG_CHECK": title = `${adv} подтяните средний чек до ${t}`; break;
    case "CAT_SHARE": title = `${adv} предлагайте выпечку и сладкое: цель — ${t} выручки окна`; break;
    case "RPH": title = `${adv} держите темп: цель — ${t} чека в час`; break;
    case "RETURNS": title = `${adv} сверяйте заказ с покупателем до пробития: возвратов не больше ${t}`; break;
    case "DISCOUNT": title = `${adv} скидки не больше ${t} от суммы чеков`; break;
  }
  const down = SPOT_META[c.metric].down;
  const peerWord = down ? "у коллег" : "у коллег";
  const wdNote = c.scope === "weekday" ? ` Ваши ${WEEKDAYS_LOC[wdIdx]} слабее общего уровня.` : c.weekdayDrop ? ` По ${WEEKDAYS_LOC[c.weekdayDrop.wd]} у вас чуть слабее, чем обычно (${formatSpot(c.metric, c.weekdayDrop.weekdayValue)} против ${formatSpot(c.metric, c.weekdayDrop.overall)}).` : "";
  const reason = `Почему эта задача: ${SPOT_META[c.metric].label.toLowerCase()} ${WINDOW_LOWER[c.window]} у вас ${formatSpot(c.metric, c.mine)}, ${peerWord} ${formatSpot(c.metric, c.peer)}. Это примерно ${rub(c.effectKop)} за смену.${wdNote} Шаг небольшой: ${formatSpot(c.metric, c.target)}, не выше уровня, который коллеги показывают в лучшей четверти смен.`;
  return {
    kind: "WEAK_SPOT", title, rewardKop: c.rewardKop, reason,
    params: {
      window: c.window, metric: c.metric, down, target: Math.round(c.target * SPOT_META[c.metric].scale),
      minBase: Math.max(SPOT_MINIMUM[c.metric], 0), minReceipts: SPOT_MINIMUM[c.metric],
    },
  };
}

/** Сколько наблюдений в смене нужно, чтобы цель можно было засчитать. */
export const SPOT_MINIMUM: Record<SpotMetric, number> = { ITEMS: 8, ATTACH: 5, AVG_CHECK: 8, CAT_SHARE: 8, RPH: 8, RETURNS: 15, DISCOUNT: 15 };

/** Прогресс цели «слабое место» по итогам (или текущему состоянию) смены. */
export function spotGoalProgress(p: { metric?: string; window?: WindowKey | null; target: number; down?: boolean; minBase?: number }, data: { q?: Partial<Record<WindowKey, WindowQuality>> }): { current: number; target: number; pct: number; done: boolean; label: string } {
  const metric = p.metric as SpotMetric;
  const meta = SPOT_META[metric];
  const w = p.window ?? "morning";
  const stat = { userId: "", outletId: "", date: "", revenueKop: 0, receipts: 0, data: { hours: {}, categories: {}, products: {}, q: data.q } } as ShiftStat;
  const v = meta ? spotValue(metric, [stat], w) : null;
  const need = p.minBase ?? SPOT_MINIMUM[metric] ?? 5;
  const enough = !!v && v.n >= need;
  const current = v ? Math.round(v.value * meta.scale) : 0;
  const fmt = (x: number) => formatSpot(metric, x / meta.scale);
  let pctDone: number;
  if (!v) pctDone = 0;
  else if (p.down) pctDone = current <= p.target ? 100 : Math.max(0, Math.min(99, Math.round((p.target / Math.max(current, 1)) * 100)));
  else pctDone = p.target ? Math.min(100, Math.round((current / p.target) * 100)) : 0;
  const done = enough && (p.down ? current <= p.target : current >= p.target);
  const label = !v ? "чеков в этой части дня пока нет" : `${fmt(current)} из ${fmt(p.target)}${p.down ? " (не больше)" : ""}${enough ? "" : ` · нужно наблюдений: ${need}, пока ${Math.floor(v.n)}`}`;
  return { current, target: p.target, pct: done ? 100 : Math.min(pctDone, 99), done, label };
}

// ───────────── Прогресс по сменам ─────────────

export interface SpotState {
  metric: string;
  window: string;
  baseline: number;
  reference: number;
  threshold: number;
  /** YYYY-MM-DD, с которой считаем смены. */
  startedOn: string;
}

/** Порог «слабое место подтянуто»: 60% пути от своего уровня к ориентиру коллег. */
export function masteryThreshold(metric: SpotMetric, baseline: number, reference: number): number {
  const m = SPOT_META[metric];
  const raw = baseline + (reference - baseline) * 0.6;
  return m.down ? roundStep(raw, m.step / 5, true) : roundStep(raw, m.step / 5, false);
}

export interface SpotProgress {
  streak: number;
  tracked: number;
  best: number | null;
  history: { date: string; value: number }[];
  mastered: boolean;
  masteredOn: string | null;
}

/** Смены с даты старта: серия подряд на уровне порога; N подряд — слабое место подтянуто. */
export function evaluateSpot(state: SpotState, own: ShiftStat[], needStreak: number): SpotProgress {
  const metric = state.metric as SpotMetric;
  const meta = SPOT_META[metric];
  const w = state.window as WindowKey;
  const rows = own.filter((s) => s.date >= state.startedOn && s.data.q).sort((a, b) => a.date.localeCompare(b.date));
  const merged = new Map<string, ShiftStat[]>();
  for (const s of rows) merged.set(s.date, [...(merged.get(s.date) ?? []), s]);
  let streak = 0, tracked = 0, best: number | null = null, mastered = false, masteredOn: string | null = null;
  const history: { date: string; value: number }[] = [];
  for (const [date, list] of merged) {
    const v = spotValue(metric, list, w);
    if (!v || v.n < meta.minShift) continue;
    tracked++;
    history.push({ date, value: v.value });
    best = best == null ? v.value : meta.down ? Math.min(best, v.value) : Math.max(best, v.value);
    const hit = meta.down ? v.value <= state.threshold + 1e-9 : v.value >= state.threshold - 1e-9;
    streak = hit ? streak + 1 : 0;
    if (!mastered && streak >= needStreak) { mastered = true; masteredOn = date; }
  }
  return { streak, tracked, best, history: history.slice(-12), mastered, masteredOn };
}

export interface SpotRow { key: string; status: string; at: string }

/** Следующее слабое место: самое дорогое из ещё не подтянутых недавно и не пропущенных. */
export function nextSpot(candidates: SpotCandidate[], past: SpotRow[], today: string): SpotCandidate | null {
  const daysAgo = (d: string) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000);
  const blocked = new Set(past.filter((p) => (p.status === "MASTERED" && daysAgo(p.at) < 30) || (p.status === "SKIPPED" && daysAgo(p.at) < 21)).map((p) => p.key));
  return candidates.find((c) => !blocked.has(c.key)) ?? null;
}

/** Сколько смен под наблюдением без успеха, после которых коуч пробует другое слабое место. */
export const SPOT_PATIENCE = 12;
