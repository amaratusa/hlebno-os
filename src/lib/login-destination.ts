// Telegram links may bring a logged-out user straight to one purchase or their profile.
// Never accept an arbitrary path, host or query string as a login destination.
export function loginDestination(value: unknown): string {
  return typeof value === "string" && (/^\/purchasing(?:\/[A-Za-z0-9_-]{1,64})?(?![\s\S])/.test(value) || value === "/settings")
    ? value
    : "/";
}
