export const JOBS_BOT_USERNAME = "ladno_jobs_bot";
export const BAKERY_ADDRESS = "СПб, ул. Парашютная, 23к2";

export const JOB_VACANCY_LABELS: Record<string, string> = {
  BARISTA_CASHIER: "Бариста-кассир",
  BAKER: "Пекарь / помощник пекаря",
};

export const JOB_EXPERIENCE_LABELS: Record<string, string> = {
  NONE: "Без опыта",
  UNDER_1Y: "До года",
  OVER_1Y: "Больше года",
};

export const JOB_SCHEDULE_LABELS: Record<string, string> = {
  TWO_TWO_MORNING: "2/2 утро",
  TWO_TWO_DAY: "2/2 день",
  DISCUSS: "Обсудим",
};

export const JOB_START_WHEN_LABELS: Record<string, string> = {
  NOW: "Сразу",
  IN_WEEK: "Через неделю",
  LATER: "Позже",
};

export const JOB_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Черновик",
  NEW: "Новый",
  INVITED: "Приглашён",
  INTERNSHIP: "Вышел на стажировку",
  REJECTED: "Отказ",
};

export const KNOWN_SOURCE_LABELS: Record<string, string> = {
  direct: "Прямой переход",
  job_s1: "Уличный баннер 1 (точка)",
  job_s2: "Уличный баннер 2 (диалог)",
  job_s3: "Уличный баннер 3 (окно в 6 утра)",
  job_s4: "Уличный баннер 4 (фартук)",
  job_v1: "Онлайн-плакат 1 (тёмный)",
  job_v2: "Онлайн-плакат 2 (типографика)",
  job_v3: "Онлайн-плакат 3 (карточки)",
  job_v4: "Онлайн-плакат 4 (терракота)",
};

export function jobSourceLabel(source: string | null | undefined): string {
  const key = source?.trim() || "direct";
  return KNOWN_SOURCE_LABELS[key] ? `${key} · ${KNOWN_SOURCE_LABELS[key]}` : key;
}

export function jobVacancyLabel(v: string | null | undefined): string {
  if (!v) return "Не указана";
  return JOB_VACANCY_LABELS[v] ?? v;
}

export function jobExperienceLabel(v: string | null | undefined): string {
  if (!v) return "—";
  return JOB_EXPERIENCE_LABELS[v] ?? v;
}

export function jobScheduleLabel(v: string | null | undefined): string {
  if (!v) return "—";
  return JOB_SCHEDULE_LABELS[v] ?? v;
}

export function jobStartWhenLabel(v: string | null | undefined): string {
  if (!v) return "—";
  return JOB_START_WHEN_LABELS[v] ?? v;
}

export function jobStatusLabel(v: string | null | undefined): string {
  if (!v) return "—";
  return JOB_STATUS_LABELS[v] ?? v;
}

export function sanitizeJobSource(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return cleaned || null;
}

export function normalizeRuPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 10) digits = "7" + digits;
  else if (digits.length === 11 && digits.startsWith("8")) digits = "7" + digits.slice(1);
  if (!/^7\d{10}$/.test(digits)) return null;
  return `+7 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7, 9)}-${digits.slice(9, 11)}`;
}

/** Возвращает Date на завтра в указанный час (МСК, UTC+3). */
export function tomorrowMskAt(hourMsk: number, now: Date = new Date()): Date {
  const mskDateStr = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(now);
  const [y, m, d] = mskDateStr.split("-").map(Number);
  // UTC+3: tomorrow at hourMsk MSK = UTC (hourMsk - 3)
  return new Date(Date.UTC(y, m - 1, d + 1, hourMsk - 3, 0, 0, 0));
}

export function formatMskInterview(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return (
    new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Europe/Moscow",
      weekday: "short",
      day: "2-digit",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date) + " МСК"
  );
}
