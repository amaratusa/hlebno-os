import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { PosApp } from "./pos-app";

export const metadata: Metadata = { title: "Касса" };

export default async function PosPage() {
  await requirePagePerm("pos.use");
  return <PosApp />;
}
