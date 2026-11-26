"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Section } from "@/components/kit/page";
import { DataTable, type Column, type Filter, type RowAction } from "@/components/kit/data-table";
import { EntityFormDialog, type Field } from "@/components/kit/entity-form";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";

type Row = { id: string } & Record<string, unknown>;

/**
 * Универсальный экран справочника: таблица, создание, редактирование, удаление с подтверждением.
 * Права проверяются на сервере; canEdit только скрывает кнопки.
 */
export function ResourceManager<T extends Row>({
  title, description, apiPath, rows, fields, columns, filters, search, searchPlaceholder, canEdit, newLabel = "Добавить", entityLabel,
  createInitial = {}, toInitial, empty, onRowClick, extraActions = [], headerActions, hideHeader, onCreated, deleteHint, editTitle, beforeTable, initialSearch, initialFilters,
}: {
  title: string;
  description?: ReactNode;
  apiPath: string;
  rows: T[];
  fields: Field[];
  columns: Column<T>[];
  filters?: Filter<T>[];
  search?: (row: T) => string;
  searchPlaceholder?: string;
  canEdit: boolean;
  newLabel?: string;
  entityLabel: string;
  createInitial?: Record<string, unknown>;
  toInitial?: (row: T) => Record<string, unknown>;
  empty: { icon: ReactNode; title: string; description?: ReactNode };
  onRowClick?: (row: T) => void;
  extraActions?: RowAction<T>[];
  headerActions?: ReactNode;
  hideHeader?: boolean;
  onCreated?: (row: T) => void;
  deleteHint?: string;
  editTitle?: (row: T) => string;
  beforeTable?: ReactNode;
  initialSearch?: string;
  initialFilters?: Record<string, string>;
}) {
  const router = useRouter();
  const urlQ = useSearchParams().get("q") ?? undefined;
  const confirm = useConfirm();
  const [editing, setEditing] = useState<T | "new" | null>(null);
  const actions: RowAction<T>[] = canEdit
    ? [
        { label: "Изменить", onSelect: (r) => setEditing(r) },
        ...extraActions,
        {
          label: "Удалить", destructive: true, separatorBefore: true,
          onSelect: async (r) => {
            if (!(await confirm({ title: `Удалить: ${entityLabel.toLowerCase()}?`, description: deleteHint ?? "Действие необратимо и будет записано в журнал.", confirmLabel: "Удалить", destructive: true }))) return;
            try {
              await api("DELETE", `${apiPath}/${r.id}`);
              toast.success("Удалено");
              router.refresh();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Не удалось удалить");
            }
          },
        },
      ]
    : extraActions;
  const add = canEdit && <Button size="sm" onClick={() => setEditing("new")}><Plus /> {newLabel}</Button>;
  return (
    <>
      {!hideHeader && <PageHeader title={title} description={description} actions={<>{headerActions}{add}</>} />}
      {hideHeader && (headerActions || add) && <div className="mb-3 flex flex-wrap justify-end gap-2">{headerActions}{add}</div>}
      {beforeTable}
      <Section>
        <DataTable
          rows={rows}
          columns={columns}
          filters={filters}
          search={search}
          searchPlaceholder={searchPlaceholder}
          initialSearch={initialSearch || urlQ}
          initialFilters={initialFilters}
          actions={actions.length ? actions : undefined}
          onRowClick={onRowClick ?? (canEdit ? (r) => setEditing(r) : undefined)}
          empty={<EmptyState icon={empty.icon} title={empty.title} description={empty.description} action={add} />}
        />
      </Section>
      <EntityFormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === "new" ? `${entityLabel}: новая запись` : editing ? (editTitle?.(editing) ?? `${entityLabel}: изменить`) : ""}
        fields={fields}
        initial={editing === "new" || editing === null ? createInitial : (toInitial?.(editing) ?? editing)}
        onSubmit={async (payload) => {
          if (editing === "new") {
            const row = await api<T>("POST", apiPath, payload);
            toast.success("Сохранено");
            onCreated?.(row);
          } else if (editing) {
            await api("PATCH", `${apiPath}/${editing.id}`, payload);
            toast.success("Изменения сохранены");
          }
          router.refresh();
        }}
      />
    </>
  );
}
