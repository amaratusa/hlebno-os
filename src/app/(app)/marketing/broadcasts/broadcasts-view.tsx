"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  BellOff,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Pencil,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { MarketingNav } from "../nav";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type {
  AudienceFilter,
  AudienceType,
  LoyaltyTierName,
  getBroadcastsDashboard,
} from "@/server/ops/telegram-broadcasts";

type DashboardData = Awaited<ReturnType<typeof getBroadcastsDashboard>>;
type BroadcastItem = DashboardData["broadcasts"][number];

const DEFAULT_BUTTON_LABEL = "Открыть меню";
const DEFAULT_BUTTON_URL = "https://hlebno-site-proto.vercel.app/catalog.html";

const PRESETS: Array<{
  key: string;
  label: string;
  title: string;
  body: string;
  buttonLabel: string;
  buttonUrl: string;
}> = [
  {
    key: "evening30",
    label: "Вечерняя скидка −30%",
    title: "Вечерняя скидка −30% на всю выпечку",
    body: "Вечер в ладно. — самое вкусное время!\n\nСегодня с 19:00 до закрытия дарим скидку −30% на весь свежий хлеб, круассаны и булочки на витрине. Забегайте по дороге домой или оформляйте самовывоз на сайте.",
    buttonLabel: "Выбрать выпечку",
    buttonUrl: DEFAULT_BUTTON_URL,
  },
  {
    key: "fresh",
    label: "Свежая выпечка",
    title: "Свежая партия из печи — уже на витрине",
    body: "Только что достали из печи хрустящие круассаны, тартин на закваске и тёплые булочки с корицей.\n\nУспейте забрать к утреннему кофе — и не забудьте показать карту ладно., чтобы накопить бонусы.",
    buttonLabel: "Открыть меню",
    buttonUrl: DEFAULT_BUTTON_URL,
  },
  {
    key: "holiday",
    label: "Подарок к празднику",
    title: "Праздничное предложение от пекарни ладно.",
    body: "Поздравляем с праздником!\n\nК каждому заказу от 1 000 ₽ на этой неделе дарим фирменную слойку с сезонной начинкой. Оформляйте предзаказ на сайте — подготовим к удобному времени.",
    buttonLabel: "Оформить предзаказ",
    buttonUrl: DEFAULT_BUTTON_URL,
  },
];

const STATUS_META: Record<BroadcastItem["status"], { label: string; tone: "neutral" | "info" | "olive" | "danger" }> = {
  DRAFT: { label: "Черновик", tone: "neutral" },
  SENDING: { label: "Отправляется", tone: "info" },
  SENT: { label: "Отправлена", tone: "olive" },
  FAILED: { label: "Ошибка", tone: "danger" },
};

function formatAudienceLabel(type: AudienceType, filter: AudienceFilter | null): string {
  if (type === "TIER") return `Уровень: ${filter?.tier ?? "Старт"}`;
  if (type === "INACTIVE_DAYS") return `Не заказывали ${filter?.days ?? 14} дн.`;
  return "Все подписчики";
}

function formatMskDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    const formatted = new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Europe/Moscow",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
    return `${formatted} МСК`;
  } catch {
    return iso;
  }
}

export function BroadcastsView({ initial, canEdit }: { initial: DashboardData; canEdit: boolean }) {
  const [data, setData] = useState<DashboardData>(initial);

  // Form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [buttonLabel, setButtonLabel] = useState(DEFAULT_BUTTON_LABEL);
  const [buttonUrl, setButtonUrl] = useState(DEFAULT_BUTTON_URL);
  const [audienceType, setAudienceType] = useState<AudienceType>("ALL");
  const [tier, setTier] = useState<LoyaltyTierName>("Свой");
  const [inactiveDays, setInactiveDays] = useState<number>(14);
  const [testChatId, setTestChatId] = useState(initial.defaultTestChatId);

  // Live audience counter
  const [audienceCount, setAudienceCount] = useState<number>(initial.stats.activeForPromo);
  const [samplePhones, setSamplePhones] = useState<string[]>([]);
  const [counting, setCounting] = useState(false);

  // Busy states
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Send confirmation dialog
  const [confirmTarget, setConfirmTarget] = useState<{
    id: string;
    title: string;
    segmentLabel: string;
    count: number;
  } | null>(null);

  // Preview image error fallback
  const [previewImgBroken, setPreviewImgBroken] = useState(false);

  const currentAudienceFilter = useMemo<AudienceFilter | null>(() => {
    if (audienceType === "TIER") return { tier };
    if (audienceType === "INACTIVE_DAYS") return { days: inactiveDays };
    return null;
  }, [audienceType, tier, inactiveDays]);

  useEffect(() => {
    setPreviewImgBroken(false);
  }, [imageUrl]);

  useEffect(() => {
    let cancelled = false;
    setCounting(true);
    fetch("/api/v1/marketing/broadcasts/audience-count", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        audienceType,
        audienceFilter: currentAudienceFilter,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && j && typeof j.count === "number") {
          setAudienceCount(j.count);
          setSamplePhones(Array.isArray(j.samplePhonesMasked) ? j.samplePhonesMasked : []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCounting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [audienceType, currentAudienceFilter, data.stats.activeForPromo]);

  async function reload() {
    const res = await fetch("/api/v1/marketing/broadcasts");
    if (res.ok) {
      const fresh: DashboardData = await res.json();
      setData(fresh);
    }
  }

  function resetForm() {
    setEditingId(null);
    setTitle("");
    setBody("");
    setImageUrl("");
    setButtonLabel(DEFAULT_BUTTON_LABEL);
    setButtonUrl(DEFAULT_BUTTON_URL);
    setAudienceType("ALL");
    setTier("Свой");
    setInactiveDays(14);
  }

  function applyPreset(preset: (typeof PRESETS)[number]) {
    setTitle(preset.title);
    setBody(preset.body);
    setButtonLabel(preset.buttonLabel);
    setButtonUrl(preset.buttonUrl);
    toast.success(`Загружен шаблон «${preset.label}»`);
  }

  function loadDraftIntoForm(b: BroadcastItem) {
    setEditingId(b.id);
    setTitle(b.title);
    setBody(b.body);
    setImageUrl(b.imageUrl ?? "");
    setButtonLabel(b.buttonLabel ?? "");
    setButtonUrl(b.buttonUrl ?? "");
    setAudienceType(b.audienceType);
    if (b.audienceType === "TIER" && b.audienceFilter?.tier) {
      setTier(b.audienceFilter.tier);
    }
    if (b.audienceType === "INACTIVE_DAYS" && b.audienceFilter?.days) {
      setInactiveDays(b.audienceFilter.days);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function buildPayload() {
    return {
      title: title.trim(),
      body: body.trim(),
      imageUrl: imageUrl.trim() || null,
      buttonLabel: buttonLabel.trim() || null,
      buttonUrl: buttonUrl.trim() || null,
      audienceType,
      audienceFilter: currentAudienceFilter,
    };
  }

  async function saveDraftInternal(): Promise<BroadcastItem | null> {
    const payload = buildPayload();
    if (!payload.title) {
      toast.error("Укажите название кампании");
      return null;
    }
    if (!payload.body) {
      toast.error("Введите текст сообщения");
      return null;
    }
    setSaving(true);
    try {
      const url = editingId
        ? `/api/v1/marketing/broadcasts/${editingId}`
        : "/api/v1/marketing/broadcasts";
      const method = editingId ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error || "Не удалось сохранить черновик");
        return null;
      }
      const saved = j.broadcast as BroadcastItem;
      setEditingId(saved.id);
      await reload();
      return saved;
    } catch {
      toast.error("Сетевая ошибка при сохранении");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveDraft() {
    const saved = await saveDraftInternal();
    if (saved) {
      toast.success(editingId ? "Черновик обновлён" : "Черновик рассылки сохранён");
    }
  }

  async function handleSendTest(targetId?: string) {
    let id = targetId ?? editingId;
    if (!id) {
      const saved = await saveDraftInternal();
      if (!saved) return;
      id = saved.id;
    }
    setTestingId(id);
    try {
      const res = await fetch(`/api/v1/marketing/broadcasts/${id}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: testChatId.trim() || undefined }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error || "Не удалось отправить тест");
        return;
      }
      toast.success(`Тестовое сообщение отправлено в Telegram (Chat ID: ${j.chatId})`);
    } catch {
      toast.error("Сетевая ошибка при тестовой отправке");
    } finally {
      setTestingId(null);
    }
  }

  async function requestSendFromForm() {
    const saved = await saveDraftInternal();
    if (!saved) return;
    setConfirmTarget({
      id: saved.id,
      title: saved.title,
      segmentLabel: formatAudienceLabel(audienceType, currentAudienceFilter),
      count: audienceCount,
    });
  }

  async function requestSendFromRow(b: BroadcastItem) {
    const res = await fetch("/api/v1/marketing/broadcasts/audience-count", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        audienceType: b.audienceType,
        audienceFilter: b.audienceFilter,
      }),
    });
    const j = res.ok ? await res.json().catch(() => ({ count: 0 })) : { count: 0 };
    setConfirmTarget({
      id: b.id,
      title: b.title,
      segmentLabel: formatAudienceLabel(b.audienceType, b.audienceFilter),
      count: typeof j.count === "number" ? j.count : 0,
    });
  }

  async function executeSend() {
    if (!confirmTarget) return;
    const target = confirmTarget;
    setConfirmTarget(null);
    setSendingId(target.id);
    try {
      const res = await fetch(`/api/v1/marketing/broadcasts/${target.id}/send`, {
        method: "POST",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error || "Ошибка запуска рассылки");
        return;
      }
      if (j.empty) {
        toast.warning(j.message || "В сегменте 0 получателей");
        return;
      }
      toast.success(
        `Рассылка завершена: доставлено ${j.sentCount} из ${j.totalRecipients}${j.failedCount > 0 ? `, ошибок: ${j.failedCount}` : ""}`,
      );
      if (editingId === target.id) resetForm();
      await reload();
    } catch {
      toast.error("Сетевая ошибка при отправке рассылки");
    } finally {
      setSendingId(null);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/v1/marketing/broadcasts/${id}`, { method: "DELETE" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error || "Не удалось удалить черновик");
        return;
      }
      if (editingId === id) resetForm();
      toast.success("Черновик удалён");
      await reload();
    } catch {
      toast.error("Сетевая ошибка при удалении");
    } finally {
      setDeletingId(null);
    }
  }

  const mskTimeNow = useMemo(() => {
    try {
      return new Intl.DateTimeFormat("ru-RU", {
        timeZone: "Europe/Moscow",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date());
    } catch {
      return "14:30";
    }
  }, []);

  return (
    <div className="space-y-5">
      <MarketingNav />

      <PageHeader
        eyebrow="Маркетинг · Telegram-рассылки"
        title="Рассылки в Telegram"
        description="Акции, свежие новинки и персональные предложения гостям пекарни через Telegram-бота с мягкой отпиской от рекламы."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={data.botConfigured ? "olive" : "warning"}>
              <Send className="size-3" />
              @{data.botUsername} · {data.botConfigured ? "бот активен" : "токен не задан"}
            </Pill>
          </div>
        }
      />

      {/* Сводка базы подписчиков */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric
          label="Всего в боте"
          value={data.stats.totalLinked}
          hint="Привязали Telegram"
        />
        <Metric
          label="Доступны для акций"
          value={data.stats.activeForPromo}
          tone="olive"
          hint="Согласны на рассылки"
        />
        <Metric
          label="Отписались от акций"
          value={data.stats.optedOut}
          tone={data.stats.optedOut > 0 ? "warning" : "default"}
          hint="Коды входа приходят"
        />
        <div className="rounded-xl border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">По уровням карты</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Pill tone="neutral">Старт: {data.stats.byTier["Старт"]}</Pill>
            <Pill tone="olive">Свой: {data.stats.byTier["Свой"]}</Pill>
            <Pill tone="warning">Про: {data.stats.byTier["Про"]}</Pill>
          </div>
          <div className="mt-1 truncate text-xs text-muted-foreground">Доступные подписчики</div>
        </div>
      </div>

      {/* Конструктор кампании + живой предпросмотр */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Section
          className="lg:col-span-7"
          title={editingId ? "Редактирование черновика" : "Новая рассылка"}
          description="Настройте текст, картинку, кнопку перехода и сегмент гостей."
          actions={
            editingId ? (
              <Button variant="ghost" size="sm" onClick={resetForm}>
                <RotateCcw className="mr-1.5 size-3.5" />
                Новый черновик
              </Button>
            ) : undefined
          }
          padded
        >
          <div className="space-y-4">
            {/* Быстрые шаблоны */}
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Быстрые шаблоны</Label>
              <div className="flex flex-wrap gap-2">
                {PRESETS.map((p) => (
                  <Button
                    key={p.key}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => applyPreset(p)}
                    disabled={!canEdit}
                    className="h-7 text-xs"
                  >
                    <Sparkles className="mr-1 size-3 text-olive" />
                    {p.label}
                  </Button>
                ))}
              </div>
            </div>

            {/* Название */}
            <div className="space-y-1.5">
              <Label htmlFor="bc-title">Название кампании (внутреннее)</Label>
              <Input
                id="bc-title"
                placeholder="Например: Вечерняя скидка −30% в пятницу"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                disabled={!canEdit}
              />
            </div>

            {/* Текст сообщения */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="bc-body">Текст сообщения</Label>
                <span className="num text-[11px] text-muted-foreground">{body.length} / 3500</span>
              </div>
              <Textarea
                id="bc-body"
                rows={5}
                placeholder="Напишите текст акции для гостей…"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={3500}
                disabled={!canEdit}
              />
            </div>

            {/* Картинка */}
            <div className="space-y-1.5">
              <Label htmlFor="bc-image">Картинка (опционально, ссылка https://)</Label>
              <Input
                id="bc-image"
                type="url"
                placeholder="https://..."
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                disabled={!canEdit}
              />
            </div>

            {/* Кнопка под сообщением */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bc-btn-label">Текст кнопки (опционально)</Label>
                <Input
                  id="bc-btn-label"
                  placeholder="Открыть меню"
                  value={buttonLabel}
                  onChange={(e) => setButtonLabel(e.target.value)}
                  maxLength={64}
                  disabled={!canEdit}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bc-btn-url">Ссылка кнопки (https://)</Label>
                <Input
                  id="bc-btn-url"
                  type="url"
                  placeholder={DEFAULT_BUTTON_URL}
                  value={buttonUrl}
                  onChange={(e) => setButtonUrl(e.target.value)}
                  disabled={!canEdit}
                />
              </div>
            </div>

            {/* Выбор аудитории */}
            <div className="space-y-2.5 rounded-lg border bg-muted/30 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="flex items-center gap-1.5 text-sm font-medium">
                  <Users className="size-4 text-olive" />
                  Аудитория рассылки
                </Label>
                <Pill tone={audienceCount > 0 ? "olive" : "neutral"}>
                  {counting ? "Подсчёт…" : `Получателей: ${audienceCount}`}
                </Pill>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {(
                  [
                    { value: "ALL", label: "Все подписчики" },
                    { value: "TIER", label: "По уровню карты" },
                    { value: "INACTIVE_DAYS", label: "Давно не заказывали" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setAudienceType(opt.value)}
                    className={`rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors ${
                      audienceType === opt.value
                        ? "border-olive bg-olive-soft text-accent-foreground"
                        : "border-border bg-card text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {audienceType === "TIER" && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs text-muted-foreground">Уровень карты ладно.:</span>
                  {(["Старт", "Свой", "Про"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setTier(t)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                        tier === t
                          ? "border-olive bg-olive text-olive-foreground"
                          : "border-border bg-card text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {t} ({data.stats.byTier[t]})
                    </button>
                  ))}
                </div>
              )}

              {audienceType === "INACTIVE_DAYS" && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs text-muted-foreground">Не оформляли заказ более:</span>
                  {[7, 14, 30].map((d) => (
                    <button
                      key={d}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setInactiveDays(d)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                        inactiveDays === d
                          ? "border-olive bg-olive text-olive-foreground"
                          : "border-border bg-card text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {d} дней
                    </button>
                  ))}
                </div>
              )}

              {samplePhones.length > 0 && (
                <div className="text-[11px] text-muted-foreground">
                  Примеры в сегменте: {samplePhones.join(", ")}
                </div>
              )}
            </div>

            {/* Тест себе */}
            <div className="space-y-2 rounded-lg border bg-muted/20 p-3.5">
              <Label htmlFor="bc-test-chat" className="text-xs font-medium">
                Тестовая отправка себе (Telegram Chat ID)
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="bc-test-chat"
                  placeholder="Например: 123456789 (из Настроек → Telegram-алерты)"
                  value={testChatId}
                  onChange={(e) => setTestChatId(e.target.value)}
                  className="sm:flex-1"
                  disabled={!canEdit}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleSendTest()}
                  disabled={!canEdit || saving || testingId !== null}
                >
                  <Send className="mr-1.5 size-4" />
                  {testingId ? "Отправка…" : "Отправить тест себе"}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Чтобы получить тестовое сообщение, сначала откройте диалог с @{data.botUsername} в Telegram.
              </p>
            </div>

            {/* Основные действия */}
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSaveDraft}
                  disabled={saving || sendingId !== null}
                >
                  <Save className="mr-1.5 size-4" />
                  {saving ? "Сохранение…" : editingId ? "Сохранить изменения" : "Сохранить черновик"}
                </Button>
                <Button
                  type="button"
                  onClick={requestSendFromForm}
                  disabled={saving || sendingId !== null || !title.trim() || !body.trim()}
                >
                  <Send className="mr-1.5 size-4" />
                  {sendingId ? "Отправка рассылки…" : "Отправить рассылку"}
                </Button>
              </div>
            )}
          </div>
        </Section>

        {/* Живой предпросмотр в стиле Telegram */}
        <Section
          className="lg:col-span-5"
          title="Предпросмотр в Telegram"
          description={`Как сообщение увидят гости от @${data.botUsername}`}
          padded
        >
          <div className="overflow-hidden rounded-xl border border-border/80 bg-[#0E1621] text-[#F5F5F5] shadow-sm">
            {/* Шапка чата Telegram */}
            <div className="flex items-center gap-2.5 border-b border-white/10 bg-[#17212B] px-3.5 py-2.5">
              <div className="grid size-9 shrink-0 place-items-center rounded-full bg-[#160F0D] text-sm font-bold text-[#F4EFE6] ring-1 ring-white/10">
                <span>
                  Л<span className="text-[#C34D25]">.</span>
                </span>
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold leading-tight">ладно. · Бот пекарни</div>
                <div className="truncate text-[11px] text-[#7F91A4]">@{data.botUsername} · бот</div>
              </div>
            </div>

            {/* Область сообщения */}
            <div className="space-y-1.5 p-3.5">
              <div className="max-w-[92%] overflow-hidden rounded-2xl rounded-tl-sm bg-[#182533] shadow-sm">
                {imageUrl.trim() && (
                  <div className="relative bg-black/30">
                    {!previewImgBroken ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={imageUrl.trim()}
                        alt="Предпросмотр изображения кампании"
                        className="max-h-48 w-full object-cover"
                        onError={() => setPreviewImgBroken(true)}
                      />
                    ) : (
                      <div className="flex h-28 items-center justify-center gap-2 text-xs text-[#7F91A4]">
                        <ImageIcon className="size-4" />
                        Не удалось загрузить картинку по ссылке
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2 px-3.5 py-2.5 text-[13.5px] leading-relaxed">
                  {body.trim() ? (
                    <div className="whitespace-pre-wrap break-words text-[#F5F5F5]">{body}</div>
                  ) : (
                    <div className="italic text-[#7F91A4]">
                      Введите текст сообщения слева или выберите готовый шаблон — здесь сразу появится предпросмотр.
                    </div>
                  )}
                  <div className="text-[11.5px] italic text-[#8FA2B5]">
                    Отписаться от акций: /unsubscribe
                  </div>
                  <div className="flex justify-end text-[10.5px] text-[#6C7E8F]">{mskTimeNow}</div>
                </div>
              </div>

              {/* Inline-кнопки Telegram */}
              <div className="max-w-[92%] space-y-1">
                {buttonLabel.trim() && buttonUrl.trim() && (
                  <div className="flex items-center justify-center gap-1.5 rounded-lg bg-[#243447] px-3 py-2 text-center text-xs font-medium text-[#E8F1FA]">
                    <span className="truncate">{buttonLabel.trim()}</span>
                    <ExternalLink className="size-3 shrink-0 opacity-75" />
                  </div>
                )}
                <div className="flex items-center justify-center gap-1.5 rounded-lg bg-[#1F2D3D] px-3 py-1.5 text-center text-[11.5px] text-[#9BB0C4]">
                  <BellOff className="size-3 shrink-0" />
                  <span>Отписаться от акций</span>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-lg border bg-muted/25 px-3 py-2.5 text-xs text-muted-foreground">
            Гость может в один шаг отключить рекламные акции командой <code className="rounded bg-muted px-1 py-0.5 text-[11px]">/unsubscribe</code> или кнопкой под сообщением. Коды входа на сайт и уведомления по заказам продолжат приходить.
          </div>
        </Section>
      </div>

      {/* Журнал кампаний */}
      <Section
        title="Журнал рассылок"
        description="История всех кампаний и черновиков. Отправленные рассылки сохраняются с итогами доставки."
      >
        {data.broadcasts.length === 0 ? (
          <EmptyState
            icon={<Send />}
            title="Пока нет ни одной рассылки"
            description="Создайте первую кампанию выше, отправьте тестовое сообщение себе и запустите рассылку по гостям."
          />
        ) : (
          <>
            {/* Десктопная таблица */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">Кампания</th>
                    <th className="px-4 py-2.5 font-medium">Сегмент</th>
                    <th className="px-4 py-2.5 font-medium">Статус</th>
                    <th className="px-4 py-2.5 font-medium">Доставка</th>
                    <th className="px-4 py-2.5 font-medium">Дата</th>
                    {canEdit && <th className="px-4 py-2.5 text-right font-medium">Действия</th>}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.broadcasts.map((b) => {
                    const meta = STATUS_META[b.status] ?? STATUS_META.DRAFT;
                    const isDraft = b.status === "DRAFT";
                    return (
                      <tr key={b.id} className="hover:bg-muted/25">
                        <td className="max-w-xs px-4 py-3">
                          <div className="truncate font-medium">{b.title}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{b.body}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                          {formatAudienceLabel(b.audienceType, b.audienceFilter)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Pill tone={meta.tone}>
                            {b.status === "SENT" && <CheckCircle2 className="size-3" />}
                            {meta.label}
                          </Pill>
                        </td>
                        <td className="num whitespace-nowrap px-4 py-3 text-xs">
                          {b.status === "DRAFT" ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span>
                                {b.sentCount} / {b.totalRecipients}
                              </span>
                              {b.failedCount > 0 && (
                                <Pill tone="danger">ошибок: {b.failedCount}</Pill>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="num whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                          {formatMskDate(b.sentAt ?? b.createdAt)}
                        </td>
                        {canEdit && (
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            {isDraft ? (
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => loadDraftIntoForm(b)}
                                >
                                  <Pencil className="mr-1 size-3.5" />
                                  Изменить
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => handleSendTest(b.id)}
                                  disabled={testingId === b.id}
                                >
                                  Тест
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => requestSendFromRow(b)}
                                  disabled={sendingId === b.id}
                                >
                                  <Send className="mr-1 size-3" />
                                  Отправить
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 px-2 text-destructive hover:text-destructive"
                                  onClick={() => handleDelete(b.id)}
                                  disabled={deletingId === b.id}
                                  aria-label="Удалить черновик"
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">Завершена</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Мобильные карточки */}
            <div className="divide-y md:hidden">
              {data.broadcasts.map((b) => {
                const meta = STATUS_META[b.status] ?? STATUS_META.DRAFT;
                const isDraft = b.status === "DRAFT";
                return (
                  <div key={b.id} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{b.title}</div>
                        <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{b.body}</div>
                      </div>
                      <Pill tone={meta.tone}>{meta.label}</Pill>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span>{formatAudienceLabel(b.audienceType, b.audienceFilter)}</span>
                      {b.status !== "DRAFT" && (
                        <span className="num">
                          Доставлено: {b.sentCount}/{b.totalRecipients}
                          {b.failedCount > 0 ? ` (ошибок: ${b.failedCount})` : ""}
                        </span>
                      )}
                      <span className="num">{formatMskDate(b.sentAt ?? b.createdAt)}</span>
                    </div>
                    {canEdit && isDraft && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => loadDraftIntoForm(b)}>
                          <Pencil className="mr-1 size-3" />
                          Изменить
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => handleSendTest(b.id)}
                          disabled={testingId === b.id}
                        >
                          Тест
                        </Button>
                        <Button
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => requestSendFromRow(b)}
                          disabled={sendingId === b.id}
                        >
                          <Send className="mr-1 size-3" />
                          Отправить
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs text-destructive"
                          onClick={() => handleDelete(b.id)}
                          disabled={deletingId === b.id}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Section>

      {/* Диалог подтверждения запуска рассылки */}
      <AlertDialog open={Boolean(confirmTarget)} onOpenChange={(open) => !open && setConfirmTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Запустить рассылку в Telegram?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  Кампания <strong className="text-foreground">«{confirmTarget?.title}»</strong> будет отправлена
                  через бота <strong className="text-foreground">@{data.botUsername}</strong>.
                </p>
                <div className="rounded-md border bg-muted/40 p-2.5 text-xs">
                  <div>Сегмент: <strong className="text-foreground">{confirmTarget?.segmentLabel}</strong></div>
                  <div>Получателей сейчас: <strong className="text-foreground">{confirmTarget?.count ?? 0}</strong></div>
                </div>
                {(confirmTarget?.count ?? 0) === 0 && (
                  <p className="text-xs text-warning">
                    Сейчас в выбранном сегменте 0 получателей — кампания останется в черновиках.
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={executeSend}>
              Отправить ({confirmTarget?.count ?? 0})
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
