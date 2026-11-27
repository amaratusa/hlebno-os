import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { DisplayView } from "./display-view";

export const metadata: Metadata = { title: "Экран покупателя" };

export default async function DisplayPage() {
  await requirePagePerm("pos.use");
  return <DisplayView />;
}
