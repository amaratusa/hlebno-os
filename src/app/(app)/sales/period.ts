import { addDays, todayMsk } from "@/lib/dates";
const valid = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
export function salesPeriod(sp: { from?: string; to?: string }) {
  const to = valid(sp.to) ?? todayMsk();
  const from = valid(sp.from) ?? addDays(to, -29);
  return from <= to ? { from, to } : { from: to, to };
}
