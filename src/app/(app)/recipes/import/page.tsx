import Link from "next/link";
import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/kit/page";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { RecipeImportForm } from "./recipe-import-form";

export const metadata: Metadata = { title: "Импорт техкарт" };
export default async function RecipeImportPage() {
  await requirePagePerm("recipes.view");
  await requirePagePerm("recipes.edit");
  return <>
    <PageHeader title="Импорт техкарт из Excel" description="Проверьте состав и создайте черновики. Действующие карты не меняются." actions={<Button variant="outline" asChild><Link href="/recipes">К техкартам</Link></Button>} />
    <RecipeImportForm />
  </>;
}

