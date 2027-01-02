import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, PageHeader, Section } from "@/components/kit/page";
import { buttonVariants } from "@/components/ui/button";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { teamEarnings } from "@/server/services/earnings";
import { MotivationView } from "./motivation-view";

export const metadata: Metadata = { title: "Мотивация команды" };
export const dynamic = "force-dynamic";

export default async function MotivationPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const ctx = await requirePagePerm("earnings.manage");

  if (ctx.legalEntityIds.length === 0) {
    const canConfigure = can(ctx, "settings.manage");
    return (
      <div className="mx-auto w-full max-w-6xl">
        <PageHeader title="Мотивация команды" />
        <Section>
          <EmptyState
            title={canConfigure ? "Добавьте юрлицо, чтобы настроить мотивацию" : "Нет доступного юрлица"}
            description={canConfigure
              ? "Создайте ООО в разделе «Компания и точки». После этого здесь можно будет настроить оплату и бонусы."
              : "Обратитесь к администратору, чтобы получить доступ к своему юрлицу."}
            action={canConfigure
              ? <Link className={buttonVariants({ variant: "outline" })} href="/settings/company">Компания и точки</Link>
              : undefined}
          />
        </Section>
      </div>
    );
  }

  const { month } = await searchParams;
  const data = await teamEarnings(ctx, month ?? null);
  return <MotivationView data={JSON.parse(JSON.stringify(data))} canPayroll={can(ctx, "finance.approve") && (ctx.user.role === "OWNER" || ctx.user.role === "CEO")} me={ctx.user.id} />;
}
