import { NextResponse, type NextRequest } from "next/server";

/**
 * Быстрая отсечка неавторизованных переходов по страницам. Настоящая проверка сессии и прав
 * выполняется на сервере в каждом обработчике и серверном компоненте.
 */
export function proxy(req: NextRequest) {
  const hasSession = req.cookies.has("hos_session");
  const { pathname } = req.nextUrl;
  if (!hasSession && pathname !== "/login") {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|icons|offline.html|login|forbidden).*)"],
};
