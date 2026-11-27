/** Касса и экран покупателя — на весь экран, без меню системы. Вход проверяют сами страницы (публичная ссылка /pos/d/… — без входа). */
export default function PosLayout({ children }: { children: React.ReactNode }) {
  return <div className="h-dvh overflow-hidden">{children}</div>;
}
