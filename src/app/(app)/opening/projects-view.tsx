"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Pill, Progress, Section } from "@/components/kit/page";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { PROJECT_TONE } from "@/components/kit/tones";
import { PROJECT_STATUS_LABELS } from "@/lib/labels";
import { formatDate } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { api } from "@/lib/api-client";
import type { listProjects } from "@/server/services/opening";
import { projectFields } from "./fields";

type Project = Awaited<ReturnType<typeof listProjects>>[number];
type Opt = { value: string; label: string }[];

export function ProjectsView({ projects, entities, outlets, canEdit }: { projects: Project[]; entities: Opt; outlets: Opt; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader
        title="Открытие бизнеса"
        description="Проекты открытия точек: смета, план-факт, оплаты, задачи и документы."
        actions={canEdit && <Button onClick={() => setOpen(true)}><Plus /> Новый проект</Button>}
      />
      {projects.length === 0 ? (
        <Section><EmptyState icon={<Store />} title="Проектов пока нет" description="Создайте проект открытия, чтобы вести смету и задачи." /></Section>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {projects.map((p) => {
            const s = p.summary;
            const pct = s.planned > 0 ? Math.round((s.paid / s.planned) * 100) : 0;
            return (
              <Link key={p.id} href={`/opening/${p.id}`} className="group min-w-0 rounded-xl border bg-card p-4 transition-colors hover:border-foreground/20">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="break-words font-medium group-hover:underline">{p.name}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">{p.city}{p.address ? `, ${p.address}` : " · адрес уточняется"} · {p.targetDate ? `открытие ${formatDate(p.targetDate)}` : "дата не задана"}</div>
                  </div>
                  <Pill tone={PROJECT_TONE[p.status]}>{PROJECT_STATUS_LABELS[p.status]}</Pill>
                </div>
                <dl className="mt-4 grid grid-cols-3 gap-2 text-xs">
                  <div className="min-w-0"><dt className="text-muted-foreground">План</dt><dd className="num mt-0.5 break-words text-sm font-semibold">{formatRub(s.planned)}</dd></div>
                  <div className="min-w-0"><dt className="text-muted-foreground">Факт</dt><dd className="num mt-0.5 break-words text-sm font-semibold">{formatRub(s.fact)}</dd></div>
                  <div className="min-w-0"><dt className="text-muted-foreground">Оплачено</dt><dd className="num mt-0.5 break-words text-sm font-semibold">{formatRub(s.paid)}</dd></div>
                </dl>
                <div className="mt-3"><Progress value={pct} tone={s.warnings.length ? "warning" : "olive"} /></div>
                <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{s.itemCount} позиций · задачи {p.taskDone}/{p.taskTotal}</span>
                  {s.warnings.length > 0 && <span className="text-warning">⚠ {s.warnings.length}</span>}
                </div>
              </Link>
            );
          })}
        </div>
      )}
      <EntityFormDialog
        open={open}
        onOpenChange={setOpen}
        title="Новый проект открытия"
        fields={projectFields(entities, outlets)}
        initial={{ legalEntityId: entities[0]?.value, city: "Санкт-Петербург", status: "DRAFT" }}
        submitLabel="Создать"
        onSubmit={async (payload) => {
          const p = await api<{ id: string }>("POST", "/projects", payload);
          router.push(`/opening/${p.id}`);
        }}
      />
    </>
  );
}
