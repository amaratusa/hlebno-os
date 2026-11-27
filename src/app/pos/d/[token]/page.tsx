import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DisplayView } from "../../display/display-view";

export const metadata: Metadata = { title: "Экран покупателя" };

/** Публичный экран покупателя по ссылке из кассы. Вход не нужен, данные только для чтения. */
export default async function PublicDisplayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[\w-]{8,64}$/.test(token)) notFound();
  return <DisplayView token={token} />;
}
