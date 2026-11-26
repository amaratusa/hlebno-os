import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { MODULES } from "@/lib/nav";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { ModuleIcon } from "@/components/kit/icon";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const m = MODULES.find((x) => x.slug === slug);
  return { title: m?.title ?? "Модуль" };
}

export default async function PlannedModulePage({ params }: { params: Promise<{ slug: string }> }) {
  await requireServerCtx();
  const { slug } = await params;
  const m = MODULES.find((x) => x.slug === slug && x.status === "planned");
  if (!m) notFound();
  return (
    <>
      <PageHeader eyebrow={<Pill tone="info"><CalendarClock className="size-3" /> Запланировано · версия {m.release}</Pill>} title={m.title} description="Модуль ещё не реализован. Здесь нет данных и демонстрационных функций." />
      <div className="grid gap-4 md:grid-cols-2">
        <Section padded title={<span className="flex items-center gap-2"><ModuleIcon name={m.icon} className="size-4 text-muted-foreground" />Что будет в модуле</span>}>
          <p className="text-sm leading-relaxed">{m.scope}</p>
        </Section>
        <Section padded title="Что нужно для запуска">
          <p className="text-sm leading-relaxed">{m.needs}</p>
          <p className="mt-3 text-xs text-muted-foreground">Порядок и сроки — в <Link href="https://github.com/amaratusa/hlebno-os/blob/main/ROADMAP.md" className="underline">ROADMAP.md</Link>.</p>
        </Section>
      </div>
    </>
  );
}
