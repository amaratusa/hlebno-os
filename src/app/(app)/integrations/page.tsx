import type { Metadata } from "next";
import { Plug } from "lucide-react";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { PageHeader, Pill, Section } from "@/components/kit/page";

export const metadata: Metadata = { title: "Интеграции" };

const INTEGRATIONS = [
  { name: "Банк (Точка и др.)", status: "Ручной импорт", tone: "olive" as const, now: "Выписки CSV/XLSX загружаются в «Финансы → Импорт выписки» с защитой от дублей.", next: "Подключение по API банка после открытия расчётного счёта ООО и выдачи токена с правами только на чтение." },
  { name: "Касса: iiko или Saby", status: "Не подключено", tone: "neutral" as const, now: "Система учёта кассы ещё не выбрана.", next: "Адаптер продаж и номенклатуры (версия 3.0). Нужен выбор системы и доступ к API." },
  { name: "1С: Бухгалтерия", status: "Не подключено", tone: "neutral" as const, now: "ХЛЕБНО OS ведёт управленческий учёт и не заменяет бухгалтерию.", next: "Экспорт операций в формате обмена 1С — после выбора бухгалтерского решения." },
  { name: "Сайт ХЛЕБНО", status: "Не подключено", tone: "neutral" as const, now: "Серверная часть сайта (заказы, оплата, каталог) пока не реализована.", next: "API каталога и приём заказов (версия 3.0)." },
  { name: "Telegram-уведомления", status: "Не подключено", tone: "neutral" as const, now: "Уведомления показываются внутри системы.", next: "Бот для согласований и предупреждений о превышении бюджета. Нужен токен бота." },
  { name: "Маркировка «Честный знак»", status: "Не требуется сейчас", tone: "neutral" as const, now: "Проверить применимость к ассортименту.", next: "После утверждения ассортимента." },
];

export default async function IntegrationsPage() {
  await requirePagePerm("settings.manage");
  return (
    <>
      <PageHeader title="Интеграции" description="Статусы честные: подключено только то, что реально работает. Ключи доступа хранятся в переменных окружения сервера, не в базе и не в браузере." />
      <div className="grid gap-4 md:grid-cols-2">
        {INTEGRATIONS.map((i) => (
          <Section padded key={i.name} title={<span className="flex items-center gap-2"><Plug className="size-4 text-muted-foreground" />{i.name}</span>} actions={<Pill tone={i.tone}>{i.status}</Pill>}>
            <p className="text-sm">{i.now}</p>
            <p className="mt-2 text-xs text-muted-foreground">Дальше: {i.next}</p>
          </Section>
        ))}
      </div>
    </>
  );
}
