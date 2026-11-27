/** Короткое имя браузера и устройства из User-Agent. Полную строку оставляйте в title. */
export function formatUserAgent(ua: string | null | undefined): string {
  if (!ua?.trim()) return "Неизвестное устройство";
  const s = ua.trim();

  const product = s.match(/^([A-Za-z][\w.-]{0,40})\/[\w.~+-]+/);
  if (product && !/^Mozilla$/i.test(product[1])) {
    const tool = product[1];
    if (/^curl$/i.test(tool)) return "curl";
    if (/^Wget$/i.test(tool)) return "wget";
    if (/^HTTPie$/i.test(tool)) return "HTTPie";
    return tool;
  }

  const device = detectDevice(s);
  const browser = detectBrowser(s);
  if (browser && device) return `${browser} · ${device}`;
  return browser || device || "Другое устройство";
}

function detectDevice(s: string): string | null {
  if (/iPhone/i.test(s)) return "iPhone";
  if (/iPad/i.test(s)) return "iPad";
  if (/iPod/i.test(s)) return "iPod";
  if (/Android/i.test(s)) return "Android";
  if (/CrOS/i.test(s)) return "Chrome OS";
  if (/Macintosh|Mac OS X/i.test(s)) return "Mac";
  if (/Windows/i.test(s)) return "Windows";
  if (/Linux/i.test(s)) return "Linux";
  return null;
}

function detectBrowser(s: string): string | null {
  if (/Edg(?:e|A|iOS)?\//i.test(s)) return "Edge";
  if (/OPR\/|Opera\//i.test(s)) return "Opera";
  if (/YaBrowser\//i.test(s)) return "Яндекс";
  if (/SamsungBrowser\//i.test(s)) return "Samsung Internet";
  if (/CriOS\/|HeadlessChrome\/|Chrome\//i.test(s)) return "Chrome";
  if (/FxiOS\/|Firefox\//i.test(s)) return "Firefox";
  if (/Safari\//i.test(s)) return "Safari";
  return null;
}
