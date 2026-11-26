import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { productOptions, stockItemOptions } from "@/server/options";
import { PageHeader } from "@/components/kit/page";
import { RecipeEditor } from "../recipe-editor";

export const metadata: Metadata = { title: "Новая техкарта" };

export default async function NewRecipePage({ searchParams }: { searchParams: Promise<{ productId?: string }> }) {
  await requirePagePerm("recipes.edit");
  const { productId } = await searchParams;
  const [products, items] = await Promise.all([productOptions(), stockItemOptions(["RAW", "PACKAGING", "OTHER"])]);
  const product = products.find((p) => p.value === productId);
  return (
    <>
      <Link href="/recipes" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Техкарты</Link>
      <PageHeader title="Новая техкарта" />
      <RecipeEditor
        initial={{ productId: product?.value ?? null, name: product?.label ?? "" }}
        products={products}
        items={items.map((i) => ({ ...i, name: i.label.replace(/ \([^)]*\)$/, "") }))}
      />
    </>
  );
}
