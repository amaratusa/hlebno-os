"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { CATEGORY_GROUP_LABELS, options } from "@/lib/labels";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { listFinanceCategories } from "@/server/services/finance";
import { categoryFields } from "../fields";

type Cat = Awaited<ReturnType<typeof listFinanceCategories>>[number];

export function CategoriesView({ categories, canEdit }: { categories: Cat[]; canEdit: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState<{ open: boolean; cat?: Cat }>({ open: false });
  return (
    <>
      <PageHeader
        title="Статьи доходов и расходов"
        description="Группа статьи определяет строку в P&L и раздел в движении денег. Капвложения и деньги участников в P&L не попадают."
        actions={canEdit && <Button size="sm" onClick={() => setForm({ open: true })}><Plus /> Статья</Button>}
      />
      <Section>
        <DataTable
          rows={categories}
          search={(c) => c.name}
          filters={[
            { key: "kind", label: "Тип", options: [{ value: "INCOME", label: "Доход" }, { value: "EXPENSE", label: "Расход" }], get: (c) => c.kind },
            { key: "group", label: "Группа", options: options(CATEGORY_GROUP_LABELS), get: (c) => c.group },
          ]}
          columns={[
            { key: "name", header: "Статья", sort: (c) => c.name, cell: (c) => <span className={cn("font-medium", c.isArchived && "text-muted-foreground line-through")}>{c.name}</span> },
            { key: "kind", header: "Тип", cell: (c) => <Pill tone={c.kind === "INCOME" ? "olive" : "neutral"}>{c.kind === "INCOME" ? "Доход" : "Расход"}</Pill> },
            { key: "group", header: "Группа отчёта", sort: (c) => c.group, cell: (c) => <span className="text-xs">{CATEGORY_GROUP_LABELS[c.group]}</span> },
          ]}
          actions={canEdit ? [
            { label: "Изменить", onSelect: (c) => setForm({ open: true, cat: c }) },
            { label: "В архив", hidden: (c) => c.isArchived, onSelect: async (c) => { await api("PATCH", `/finance-categories/${c.id}`, { isArchived: true }); router.refresh(); } },
            { label: "Вернуть", hidden: (c) => !c.isArchived, onSelect: async (c) => { await api("PATCH", `/finance-categories/${c.id}`, { isArchived: false }); router.refresh(); } },
          ] : undefined}
        />
      </Section>
      <EntityFormDialog
        open={form.open}
        onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))}
        title={form.cat ? "Статья" : "Новая статья"}
        fields={categoryFields}
        initial={form.cat ?? { kind: "EXPENSE", group: "OPEX" }}
        onSubmit={async (payload) => {
          if (form.cat) await api("PATCH", `/finance-categories/${form.cat.id}`, payload);
          else await api("POST", "/finance-categories", payload);
          toast.success("Сохранено");
          router.refresh();
        }}
      />
    </>
  );
}
