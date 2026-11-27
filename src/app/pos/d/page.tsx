import type { Metadata } from "next";
import { CodeGate } from "./code-gate";

export const metadata: Metadata = { title: "Экран покупателя" };

/** Ввод короткого кода с кассы, если нет QR. */
export default function DisplayCodePage() {
  return <CodeGate />;
}
