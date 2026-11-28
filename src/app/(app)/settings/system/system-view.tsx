"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { api } from "@/lib/api-client";

interface S { aiAllowExternal: boolean; notifyOrders: boolean; notifyApprovals: boolean; notifyMessenger: boolean; onboardingDismissed: boolean; displayName: string }
interface E { smtp: boolean; appUrl: string; rateLimit: boolean; site: boolean; ai: boolean; telegram: boolean }
interface U { today: { calls: number; promptTokens: number; completionTokens: number; totalTokens: number }; week: { calls: number; promptTokens: number; completionTokens: number; totalTokens: number }; model: string | null; analyticsModel?: string | null }

function Toggle({ id, label, hint, checked, disabled, onChange }: { id: string; label: string; hint: React.ReactNode; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b py-3 last:border-0">
      <div><Label htmlFor={id}>{label}</Label><p className="mt-0.5 text-xs text-muted-foreground">{hint}</p></div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

export function SystemView({ settings, env, aiUsage, canAi }: { settings: S; env: E; aiUsage: U; canAi: boolean }) {
  const router = useRouter();
  const [name, setName] = useState(settings.displayName);
  const save = async (key: string, value: boolean | string, msg = "Сохранено") => {
    try { await api("PATCH", `/settings/${key}`, { value }); toast.success(msg); router.refresh(); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
  };
  const status = (ok: boolean, on = "Настроено", off = "Не настроено") => <Pill tone={ok ? "olive" : "neutral"}>{ok ? on : off}</Pill>;
  return (
    <>
      <PageHeader title="Системные настройки" description="Параметры, которые меняются из интерфейса. Ключи доступа и пароли задаются только в переменных окружения сервера (.env) и здесь не отображаются." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section padded title="Общее">
          <div className="grid gap-1.5">
            <Label htmlFor="dn">Название в интерфейсе</Label>
            <div className="flex gap-2"><Input id="dn" value={name} placeholder="ХЛЕБНО" onChange={(e) => setName(e.target.value)} /><Button variant="outline" onClick={() => save("company.displayName", name.trim())}>Сохранить</Button></div>
          </div>
          <Toggle id="onb" label="Показывать чек-лист первого запуска" hint="Баннер на главной с шагами настройки системы." checked={!settings.onboardingDismissed} onChange={(v) => save("onboarding.dismissed", !v)} />
          <Button variant="link" className="px-0" asChild><Link href="/onboarding">Открыть чек-лист</Link></Button>
        </Section>
        <Section padded title="AI-ассистент">
          <Toggle id="ai" label="Разрешить передачу данных во внешнюю AI-модель"
            hint={<>Включайте только при наличии правового основания (договор с провайдером, отсутствие персональных данных в запросах). Передаются только агрегированные показатели, рассчитанные системой. {!canAi && "Меняет собственник или генеральный директор."}</>}
            checked={settings.aiAllowExternal} disabled={!canAi} onChange={(v) => save("ai.allowExternal", v)} />
          <p className="text-sm">Ключ провайдера (AI_API_KEY): {status(env.ai, "задан", "не задан")}</p>
          {env.ai && (aiUsage.model || aiUsage.analyticsModel) && (
            <p className="mt-1 text-xs text-muted-foreground">
              Модели: {aiUsage.model && <>коуч <span className="num">{aiUsage.model}</span></>}
              {aiUsage.model && aiUsage.analyticsModel && " · "}
              {aiUsage.analyticsModel && <>аналитика <span className="num">{aiUsage.analyticsModel}</span></>}
            </p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            {aiUsage.today.calls
              ? <>Расход сегодня: {aiUsage.today.calls} {aiUsage.today.calls === 1 ? "запрос" : aiUsage.today.calls < 5 ? "запроса" : "запросов"} · вход {aiUsage.today.promptTokens.toLocaleString("ru-RU")} · выход {aiUsage.today.completionTokens.toLocaleString("ru-RU")} · всего {aiUsage.today.totalTokens.toLocaleString("ru-RU")} токенов.</>
              : "Сегодня запросов к модели ещё не было."}
            {aiUsage.week.calls > 0 && <> За 7 дней: {aiUsage.week.calls} {aiUsage.week.calls === 1 ? "запрос" : aiUsage.week.calls < 5 ? "запроса" : "запросов"} · {aiUsage.week.totalTokens.toLocaleString("ru-RU")} токенов.</>}
          </p>
        </Section>
        <Section padded title="Telegram-уведомления">
          <p className="mb-1 text-sm">Бот (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID): {status(env.telegram)}</p>
          <Toggle id="tgo" label="Новые заказы" hint="Сообщение в чат при новом заказе с сайта." checked={settings.notifyOrders} disabled={!env.telegram} onChange={(v) => save("telegram.notifyOrders", v)} />
          <Toggle id="tga" label="Согласования" hint="Сообщение о заявках на расход и закупку, ожидающих подтверждения." checked={settings.notifyApprovals} disabled={!env.telegram} onChange={(v) => save("telegram.notifyApprovals", v)} />
          <Toggle id="tgm" label="Объявления из мессенджера" hint="Копия сообщений канала «Объявления» в чат Telegram. Личные сообщения и чаты точек не пересылаются." checked={settings.notifyMessenger} disabled={!env.telegram} onChange={(v) => save("telegram.notifyMessenger", v)} />
        </Section>
        <Section padded title="Окружение сервера">
          <ul className="space-y-2 text-sm">
            <li className="flex justify-between gap-2">Почта для восстановления пароля (SMTP) {status(env.smtp)}</li>
            <li className="flex justify-between gap-2">Адрес приложения (APP_URL) <span className="num truncate text-muted-foreground">{env.appUrl}</span></li>
            <li className="flex justify-between gap-2">Ограничение частоты запросов {status(env.rateLimit, "Включено", "Выключено")}</li>
            <li className="flex justify-between gap-2">API для сайта (SITE_API_KEY) {status(env.site)}</li>
          </ul>
          {!env.smtp && <p className="mt-3 text-xs text-muted-foreground">Без SMTP ссылку для сброса пароля выдаёт администратор в «Пользователях».</p>}
        </Section>
      </div>
    </>
  );
}
