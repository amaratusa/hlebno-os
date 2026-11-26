import type { Metadata } from "next";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { onboardingState } from "@/server/services/ops/onboarding";
import { PageHeader, Progress, Section } from "@/components/kit/page";
import { OnboardingList } from "../ops-widgets";

export const metadata: Metadata = { title: "Первый запуск" };

export default async function OnboardingPage() {
  const ctx = await requireServerCtx();
  const o = await onboardingState(ctx);
  return (
    <>
      <PageHeader title="Первый запуск" description="Шаги настройки определяются по фактическим данным в системе и отмечаются автоматически. Демо-данные не создаются — вводите реальные сведения." />
      <Section padded className="mb-4">
        <div className="flex items-center justify-between text-sm"><span>Обязательные шаги</span><span className="num">{o.done} из {o.total}</span></div>
        <div className="mt-2"><Progress value={(o.done / o.total) * 100} /></div>
        {o.complete && <p className="mt-3 text-sm text-olive">Базовая настройка завершена. Дальше — техкарты, склад, продажи и интеграции по мере готовности.</p>}
      </Section>
      <Section><OnboardingList o={o} /></Section>
    </>
  );
}
