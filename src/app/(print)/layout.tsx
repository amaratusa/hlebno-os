import { requireServerCtx } from "@/server/auth/server-ctx";

/** Страницы печати — без меню и шапки системы. Вход проверяется здесь и на самой странице. */
export default async function PrintLayout({ children }: { children: React.ReactNode }) {
  await requireServerCtx();
  return <div className="min-h-dvh bg-white text-black">{children}</div>;
}
