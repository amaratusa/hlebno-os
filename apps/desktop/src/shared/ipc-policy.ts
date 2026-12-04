export function isCashierPage(raw: string, origin: string): boolean {
  try {
    const page = new URL(raw);
    return page.origin === origin && (page.pathname === "/pos" || page.pathname === "/pos/");
  } catch { return false; }
}

export function isPackagedPanel(raw: string, expected: string): boolean {
  try {
    const page = new URL(raw);
    page.search = "";
    page.hash = "";
    return page.href === expected;
  } catch { return false; }
}

export function mayUseCashierBridge(opts: { cashierWindow: boolean; topFrame: boolean; url: string; origin: string }) {
  return opts.cashierWindow && opts.topFrame && isCashierPage(opts.url, opts.origin);
}

export function isJournalKey(value: unknown): value is string {
  return typeof value === "string" && /^hos_pos_queue:[A-Za-z0-9_-]{1,120}$/.test(value);
}
