import { NextResponse, type NextRequest } from "next/server";

/**
 * Быстрая отсечка неавторизованных переходов по страницам. Настоящая проверка сессии и прав
 * выполняется на сервере в каждом обработчике и серверном компоненте.
 */
export function proxy(req: NextRequest) {
  const hasSession = req.cookies.has("hos_session");
  const { pathname } = req.nextUrl;
  const publicPage = ["/maplibre-gl-worker.js", "/login", "/forgot-password", "/reset-password", "/terminal"].includes(pathname) || pathname === "/pos/d" || pathname.startsWith("/pos/d/") || pathname.startsWith("/t/") || pathname === "/privacy" || pathname.startsWith("/privacy/");
  if (!hasSession && !publicPage) {
    const url = req.nextUrl.clone();
    // Кассовый компьютер точки: вместо формы входа — экран «Добро пожаловать» со списком кассиров.
    url.pathname = req.cookies.has("hos_terminal") ? "/terminal" : "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  // Путь страницы для серверного макета (кассир по PIN видит на кассе только разрешённые разделы).
  const headers = new Headers(req.headers);
  headers.set("x-hos-path", pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|icons|offline.html|login|forgot-password|reset-password|forbidden|privacy).*)"],
};
