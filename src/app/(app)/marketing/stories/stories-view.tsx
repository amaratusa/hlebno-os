"use client";
import { useState } from "react";
import type { EveningDiscountConfig } from "@/lib/site/evening-discount";
import type { StorySlide } from "@/server/services/site-p2";

interface StoryRow {
  id: string;
  title: string;
  badge: string | null;
  coverImage: string;
  slides: StorySlide[];
  sortOrder: number;
  isActive: boolean;
  isDemo: boolean;
}

export function StoriesView({
  initialStories,
  initialEvening,
  canEdit,
}: {
  initialStories: StoryRow[];
  initialEvening: EveningDiscountConfig;
  canEdit: boolean;
}) {
  const [stories, setStories] = useState<StoryRow[]>(initialStories);
  const [evening, setEvening] = useState<EveningDiscountConfig>(initialEvening);
  const [savingEvening, setSavingEvening] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [badge, setBadge] = useState("");
  const [coverImage, setCoverImage] = useState("img/sourdough.jpg");
  const [slideTitle, setSlideTitle] = useState("");
  const [slideText, setSlideText] = useState("");
  const [ctaLabel, setCtaLabel] = useState("");
  const [ctaHref, setCtaHref] = useState("catalog.html");
  const [busy, setBusy] = useState(false);

  async function saveEvening(e: React.FormEvent) {
    e.preventDefault();
    setSavingEvening(true);
    setMsg(null);
    try {
      const res = await fetch("/api/v1/ops/site-evening-discount", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(evening),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ошибка сохранения");
      setEvening(data.config);
      setMsg("Настройки вечерней скидки сохранены");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setSavingEvening(false);
    }
  }

  async function addStory(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !slideTitle.trim() || !slideText.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/v1/ops/site-stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          badge: badge.trim() || null,
          coverImage: coverImage.trim(),
          sortOrder: stories.length + 1,
          isActive: true,
          isDemo: false,
          slides: [
            {
              image: coverImage.trim(),
              title: slideTitle.trim(),
              text: slideText.trim(),
              ...(ctaLabel.trim() ? { ctaLabel: ctaLabel.trim(), ctaHref: ctaHref.trim() || "catalog.html" } : {}),
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ошибка создания");
      setStories((prev) => [...prev, data.story]);
      setTitle("");
      setBadge("");
      setSlideTitle("");
      setSlideText("");
      setCtaLabel("");
      setMsg("История добавлена");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(story: StoryRow) {
    const res = await fetch(`/api/v1/ops/site-stories/${story.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !story.isActive }),
    });
    if (res.ok) {
      setStories((prev) => prev.map((s) => (s.id === story.id ? { ...s, isActive: !s.isActive } : s)));
    }
  }

  async function removeStory(id: string) {
    const res = await fetch(`/api/v1/ops/site-stories/${id}`, { method: "DELETE" });
    if (res.ok) setStories((prev) => prev.filter((s) => s.id !== id));
  }

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-5xl">
      {msg && <div className="rounded-lg border px-4 py-2 text-sm bg-muted">{msg}</div>}

      <section className="rounded-xl border p-4 md:p-5 space-y-4">
        <div>
          <h2 className="text-lg font-semibold">«Спасаем выпечку» — вечерняя скидка</h2>
          <p className="text-sm text-muted-foreground">
            Действует по московскому времени (МСК) строго на категорию «Выпечка». Хлеб и другие категории не участвуют.
          </p>
        </div>
        <form onSubmit={saveEvening} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={evening.enabled}
              disabled={!canEdit}
              onChange={(e) => setEvening({ ...evening, enabled: e.target.checked })}
            />
            Включена
          </label>
          <label className="block text-sm">
            <span className="text-muted-foreground">Скидка, %</span>
            <input
              type="number"
              min={0}
              max={70}
              disabled={!canEdit}
              value={evening.discountPct}
              onChange={(e) => setEvening({ ...evening, discountPct: Number(e.target.value) })}
              className="mt-1 w-full rounded-md border px-3 py-1.5 bg-background"
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted-foreground">Окно (МСК)</span>
            <div className="mt-1 flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={23}
                disabled={!canEdit}
                value={evening.startHourMsk}
                onChange={(e) => setEvening({ ...evening, startHourMsk: Number(e.target.value) })}
                className="w-16 rounded-md border px-2 py-1.5 bg-background"
              />
              <span>–</span>
              <input
                type="number"
                min={1}
                max={24}
                disabled={!canEdit}
                value={evening.endHourMsk}
                onChange={(e) => setEvening({ ...evening, endHourMsk: Number(e.target.value) })}
                className="w-16 rounded-md border px-2 py-1.5 bg-background"
              />
            </div>
          </label>
          {canEdit && (
            <button
              type="submit"
              disabled={savingEvening}
              className="rounded-md bg-primary text-primary-foreground px-4 py-2 text-sm font-medium"
            >
              {savingEvening ? "Сохранение…" : "Сохранить"}
            </button>
          )}
        </form>
      </section>

      <section className="rounded-xl border p-4 md:p-5 space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Истории на главной сайта</h2>
          <p className="text-sm text-muted-foreground">
            Круглые истории под шапкой главной страницы. Используйте только изображения из проекта.
          </p>
        </div>

        <div className="divide-y">
          {stories.map((s) => (
            <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-medium flex items-center gap-2">
                  <span>{s.title}</span>
                  {s.isDemo && <span className="text-xs px-2 py-0.5 rounded bg-muted">Демо</span>}
                  {!s.isActive && <span className="text-xs px-2 py-0.5 rounded bg-muted text-muted-foreground">Скрыта</span>}
                </div>
                <div className="text-xs text-muted-foreground">
                  Обложка: {s.coverImage} · Слайдов: {s.slides.length} · Порядок: {s.sortOrder}
                </div>
              </div>
              {canEdit && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleActive(s)}
                    className="rounded-md border px-3 py-1 text-xs"
                  >
                    {s.isActive ? "Скрыть" : "Показать"}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeStory(s.id)}
                    className="rounded-md border px-3 py-1 text-xs text-destructive"
                  >
                    Удалить
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {canEdit && (
          <form onSubmit={addStory} className="pt-4 border-t grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Название кружка (напр. «Новинки»)"
              className="rounded-md border px-3 py-2 text-sm bg-background"
              required
            />
            <input
              value={coverImage}
              onChange={(e) => setCoverImage(e.target.value)}
              placeholder="Путь обложки (img/croissant.jpg)"
              className="rounded-md border px-3 py-2 text-sm bg-background"
              required
            />
            <input
              value={slideTitle}
              onChange={(e) => setSlideTitle(e.target.value)}
              placeholder="Заголовок слайда"
              className="rounded-md border px-3 py-2 text-sm bg-background"
              required
            />
            <input
              value={badge}
              onChange={(e) => setBadge(e.target.value)}
              placeholder="Бейдж (необязательно)"
              className="rounded-md border px-3 py-2 text-sm bg-background"
            />
            <textarea
              value={slideText}
              onChange={(e) => setSlideText(e.target.value)}
              placeholder="Текст слайда"
              className="sm:col-span-2 rounded-md border px-3 py-2 text-sm bg-background"
              rows={2}
              required
            />
            <input
              value={ctaLabel}
              onChange={(e) => setCtaLabel(e.target.value)}
              placeholder="Кнопка (необязательно, напр. «В каталог»)"
              className="rounded-md border px-3 py-2 text-sm bg-background"
            />
            <input
              value={ctaHref}
              onChange={(e) => setCtaHref(e.target.value)}
              placeholder="Ссылка (catalog.html)"
              className="rounded-md border px-3 py-2 text-sm bg-background"
            />
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-primary text-primary-foreground px-4 py-2 text-sm font-medium"
              >
                {busy ? "Добавление…" : "Добавить историю"}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
