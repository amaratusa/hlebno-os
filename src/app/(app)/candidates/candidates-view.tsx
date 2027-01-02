"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  FileText,
  Phone,
  RefreshCw,
  Search,
  Send,
  UserPlus,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { formatDateTime } from "@/lib/dates";
import {
  BAKERY_ADDRESS,
  JOB_VACANCY_LABELS,
  formatMskInterview,
  jobExperienceLabel,
  jobScheduleLabel,
  jobSourceLabel,
  jobStartWhenLabel,
  jobStatusLabel,
  jobVacancyLabel,
  tomorrowMskAt,
} from "@/lib/jobs";
import type {
  CandidateItem,
  CandidateStatus,
  CandidatesDashboardData,
} from "@/server/ops/candidates";

type StatusTab = "ALL" | CandidateStatus;

function statusBadge(status: string) {
  if (status === "NEW") return <Pill tone="warning">Новый</Pill>;
  if (status === "INVITED") return <Pill tone="info">Приглашён</Pill>;
  if (status === "INTERNSHIP") return <Pill tone="olive">Стажировка</Pill>;
  if (status === "REJECTED") return <Pill tone="danger">Отказ</Pill>;
  return <Pill>{jobStatusLabel(status)}</Pill>;
}

/** Преобразует Date в значение для input[type=datetime-local] в часовом поясе МСК. */
function toMskDatetimeLocal(d: Date): string {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(d)
    .replace(" ", "T");
  return parts.slice(0, 16);
}

/** Парсит значение из input[type=datetime-local] как МСК (UTC+3) в ISO-строку. */
function fromMskDatetimeLocal(val: string): string {
  if (!val) return "";
  return `${val}:00+03:00`;
}

export function CandidatesView({
  initial,
  canEdit,
  initialStatus = "ALL",
  initialVacancy = "ALL",
  initialSource = "ALL",
  initialQ = "",
  initialSelectedId = null,
}: {
  initial: CandidatesDashboardData;
  canEdit: boolean;
  initialStatus?: string;
  initialVacancy?: string;
  initialSource?: string;
  initialQ?: string;
  initialSelectedId?: string | null;
}) {
  const [data, setData] = useState<CandidatesDashboardData>(initial);
  const [status, setStatus] = useState<StatusTab>(
    ["NEW", "INVITED", "INTERNSHIP", "REJECTED"].includes(initialStatus)
      ? (initialStatus as StatusTab)
      : "ALL",
  );
  const [vacancy, setVacancy] = useState<string>(initialVacancy || "ALL");
  const [source, setSource] = useState<string>(initialSource || "ALL");
  const [q, setQ] = useState<string>(initialQ);
  const [loading, setLoading] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const selected = useMemo(
    () => data.candidates.find((c) => c.id === selectedId) ?? null,
    [data.candidates, selectedId],
  );

  const [notesDraft, setNotesDraft] = useState<string>("");
  const [interviewLocal, setInterviewLocal] = useState<string>(() => toMskDatetimeLocal(tomorrowMskAt(11)));
  const [interviewNote, setInterviewNote] = useState<string>("");
  const [saving, setSaving] = useState(false);

  function openCandidate(c: CandidateItem) {
    setSelectedId(c.id);
    setNotesDraft(c.notes ?? "");
    setInterviewLocal(c.interviewAt ? toMskDatetimeLocal(new Date(c.interviewAt)) : toMskDatetimeLocal(tomorrowMskAt(11)));
    setInterviewNote(c.interviewNote ?? "");
  }

  async function reload(next?: {
    status?: StatusTab;
    vacancy?: string;
    source?: string;
    q?: string;
  }) {
    const s = next?.status ?? status;
    const v = next?.vacancy ?? vacancy;
    const src = next?.source ?? source;
    const query = next?.q ?? q;
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (s !== "ALL") sp.set("status", s);
      if (v !== "ALL") sp.set("vacancy", v);
      if (src !== "ALL") sp.set("source", src);
      if (query.trim()) sp.set("q", query.trim());
      const res = await fetch(`/api/ops/candidates?${sp.toString()}`);
      if (!res.ok) throw new Error("Не удалось загрузить кандидатов");
      const json = (await res.json()) as CandidatesDashboardData;
      setData(json);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }

  async function patchCandidate(
    id: string,
    payload: Record<string, unknown>,
    successMsg: string,
  ) {
    setSaving(true);
    try {
      const res = await fetch(`/api/ops/candidates/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Ошибка сохранения");
      }
      if (json.telegramSent === false) {
        toast.warning(`${successMsg}, но сообщение в Telegram не доставлено`);
      } else {
        toast.success(successMsg);
      }
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setSaving(false);
    }
  }

  const tabs: { key: StatusTab; label: string; count: number }[] = [
    { key: "ALL", label: "Все", count: data.counts.ALL },
    { key: "NEW", label: "Новые", count: data.counts.NEW },
    { key: "INVITED", label: "Приглашены", count: data.counts.INVITED },
    { key: "INTERNSHIP", label: "Стажировка", count: data.counts.INTERNSHIP },
    { key: "REJECTED", label: "Отказ", count: data.counts.REJECTED },
  ];

  const maxSourceTotal = Math.max(1, ...data.sourceStats.map((s) => s.total));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Кандидаты"
        description={`Отклики из Telegram-бота @${data.botUsername} · ${BAKERY_ADDRESS}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <a
                href={`https://t.me/${data.botUsername}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Send className="mr-1.5 size-3.5" />
                @{data.botUsername}
                <ExternalLink className="ml-1.5 size-3 opacity-60" />
              </a>
            </Button>
            {data.topicUrl && (
              <Button variant="outline" size="sm" asChild>
                <a href={data.topicUrl} target="_blank" rel="noopener noreferrer">
                  Тема «Вакансии»
                  <ExternalLink className="ml-1.5 size-3 opacity-60" />
                </a>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => reload()}
              disabled={loading}
            >
              <RefreshCw className={`mr-1.5 size-3.5 ${loading ? "animate-spin" : ""}`} />
              Обновить
            </Button>
          </div>
        }
      />

      {/* Статистика по источникам (плакатам) */}
      {data.sourceStats.length > 0 && (
        <Section
          title="Статистика по источникам"
          description="Какой плакат или ссылка сколько кандидатов привёл"
        >
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {data.sourceStats.map((st) => {
              const pct = Math.round((st.total / maxSourceTotal) * 100);
              const active = source === st.source;
              return (
                <button
                  key={st.source}
                  type="button"
                  onClick={() => {
                    const nextSrc = active ? "ALL" : st.source;
                    setSource(nextSrc);
                    void reload({ source: nextSrc });
                  }}
                  className={`flex flex-col gap-1.5 rounded-lg border p-3 text-left transition-colors ${
                    active
                      ? "border-primary bg-primary/5"
                      : "border-border bg-card hover:bg-muted/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-foreground">
                      {jobSourceLabel(st.source)}
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {st.total}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary/80 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                    <span>Приглашено: {st.invited}</span>
                    <span>Стажировка: {st.internship}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </Section>
      )}

      {/* Фильтры */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {tabs.map((t) => (
            <Button
              key={t.key}
              variant={status === t.key ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setStatus(t.key);
                void reload({ status: t.key });
              }}
            >
              {t.label}
              <span className="ml-1.5 rounded-full bg-black/10 px-1.5 py-0.5 text-[11px] tabular-nums dark:bg-white/15">
                {t.count}
              </span>
            </Button>
          ))}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void reload({ q });
              }}
              placeholder="Поиск по имени, телефону, @username или заметке..."
              className="pl-8"
            />
          </div>
          <select
            aria-label="Фильтр по вакансии"
            value={vacancy}
            onChange={(e) => {
              const v = e.target.value;
              setVacancy(v);
              void reload({ vacancy: v });
            }}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="ALL">Все вакансии</option>
            {Object.entries(JOB_VACANCY_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label="Фильтр по источнику"
            value={source}
            onChange={(e) => {
              const src = e.target.value;
              setSource(src);
              void reload({ source: src });
            }}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="ALL">Все источники</option>
            {data.sources.map((src) => (
              <option key={src} value={src}>
                {jobSourceLabel(src)}
              </option>
            ))}
          </select>
          <Button variant="secondary" size="sm" onClick={() => void reload({ q })}>
            Найти
          </Button>
        </div>
      </div>

      {/* Список кандидатов */}
      {data.candidates.length === 0 ? (
        <EmptyState
          icon={<UserPlus className="size-8" />}
          title="Кандидатов пока нет"
          description={
            status !== "ALL" || vacancy !== "ALL" || source !== "ALL" || q
              ? "По выбранным фильтрам анкет не найдено. Сбросьте фильтры."
              : `Когда кандидаты заполнят анкету в @${data.botUsername}, они появятся здесь.`
          }
        />
      ) : (
        <div className="grid gap-3">
          {data.candidates.map((c) => (
            <div
              key={c.id}
              onClick={() => openCandidate(c)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openCandidate(c);
                }
              }}
              className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/20 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">
                    #{c.number}
                  </span>
                  <span className="font-semibold text-foreground">
                    {c.name || c.tgFirstName || "Без имени"}
                  </span>
                  {statusBadge(c.status)}
                  <Pill tone="neutral">{jobVacancyLabel(c.vacancy)}</Pill>
                  {c.hasResume && (
                    <Pill tone="info">
                      <FileText className="mr-1 inline size-3" />
                      Резюме
                    </Pill>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {c.phone && <span>{c.phone}</span>}
                  {c.tgUsername && <span>@{c.tgUsername}</span>}
                  <span>Опыт: {jobExperienceLabel(c.experience)}</span>
                  <span>График: {jobScheduleLabel(c.schedule)}</span>
                  <span>Выход: {jobStartWhenLabel(c.startWhen)}</span>
                </div>

                {c.interviewAt && (
                  <div className="flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400">
                    <CalendarClock className="size-3.5" />
                    Собеседование: {formatMskInterview(c.interviewAt)}
                  </div>
                )}

                {c.about && (
                  <p className="line-clamp-1 text-xs text-muted-foreground">
                    «{c.about}»
                  </p>
                )}
              </div>

              <div className="flex shrink-0 flex-row items-center justify-between gap-3 sm:flex-col sm:items-end">
                <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  <BarChart3 className="size-3" />
                  {c.source}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {formatDateTime(c.submittedAt || c.createdAt)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Карточка кандидата */}
      <Sheet open={Boolean(selected)} onOpenChange={(open) => !open && setSelectedId(null)}>
        <SheetContent className="w-[92vw] max-w-none overflow-y-auto p-5 sm:max-w-lg sm:p-6">
          {selected && (
            <div className="space-y-5 pb-6">
              <SheetHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">#{selected.number}</span>
                  {statusBadge(selected.status)}
                </div>
                <SheetTitle className="text-left text-xl">
                  {selected.name || selected.tgFirstName || "Без имени"}
                </SheetTitle>
                <div className="text-left text-sm text-muted-foreground">
                  {jobVacancyLabel(selected.vacancy)} · источник: {jobSourceLabel(selected.source)}
                </div>
              </SheetHeader>

              {/* Контакты и ответы */}
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/20 p-3.5 text-sm">
                <div>
                  <div className="text-[11px] text-muted-foreground">Телефон</div>
                  {selected.phone ? (
                    <a
                      href={`tel:${selected.phone.replace(/[^\d+]/g, "")}`}
                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                    >
                      <Phone className="size-3.5" />
                      {selected.phone}
                    </a>
                  ) : (
                    <span>—</span>
                  )}
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">Telegram</div>
                  {selected.tgUsername ? (
                    <a
                      href={`https://t.me/${selected.tgUsername}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-primary hover:underline"
                    >
                      @{selected.tgUsername}
                    </a>
                  ) : (
                    <span>ID {selected.tgChatId}</span>
                  )}
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">Опыт</div>
                  <div className="font-medium">{jobExperienceLabel(selected.experience)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">График</div>
                  <div className="font-medium">{jobScheduleLabel(selected.schedule)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">Готов выйти</div>
                  <div className="font-medium">{jobStartWhenLabel(selected.startWhen)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">Согласие 152-ФЗ</div>
                  <div className="font-medium">
                    {selected.consentGiven && selected.consentAt
                      ? formatDateTime(selected.consentAt)
                      : "Нет"}
                  </div>
                </div>
              </div>

              {selected.about && (
                <div className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">О себе</div>
                  <div className="rounded-lg border border-border bg-card p-3 text-sm whitespace-pre-wrap">
                    {selected.about}
                  </div>
                </div>
              )}

              {selected.hasResume && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-muted-foreground">Резюме</div>
                  {selected.resumeFileKind === "photo" ? (
                    <a
                      href={`/api/ops/candidates/${encodeURIComponent(selected.id)}/resume`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block overflow-hidden rounded-lg border border-border"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/ops/candidates/${encodeURIComponent(selected.id)}/resume`}
                        alt="Фото резюме кандидата"
                        className="max-h-72 w-full object-contain bg-muted/30"
                      />
                    </a>
                  ) : (
                    <Button variant="outline" size="sm" asChild>
                      <a
                        href={`/api/ops/candidates/${encodeURIComponent(selected.id)}/resume`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <FileText className="mr-1.5 size-4" />
                        Скачать файл резюме
                      </a>
                    </Button>
                  )}
                </div>
              )}

              {/* Статус */}
              {canEdit && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-muted-foreground">Статус кандидата</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(["NEW", "INVITED", "INTERNSHIP", "REJECTED"] as CandidateStatus[]).map((st) => (
                      <Button
                        key={st}
                        size="sm"
                        variant={selected.status === st ? "default" : "outline"}
                        disabled={saving || selected.status === st}
                        onClick={() =>
                          void patchCandidate(
                            selected.id,
                            { action: "status", status: st },
                            `Статус изменён: ${jobStatusLabel(st)}`,
                          )
                        }
                      >
                        {jobStatusLabel(st)}
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              {/* Пригласить на собеседование */}
              {canEdit && (
                <div className="space-y-3 rounded-xl border border-border p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <CalendarClock className="size-4 text-primary" />
                    Позвать на собеседование
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setInterviewLocal(toMskDatetimeLocal(tomorrowMskAt(11)))}
                    >
                      Завтра 11:00
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setInterviewLocal(toMskDatetimeLocal(tomorrowMskAt(15)))}
                    >
                      Завтра 15:00
                    </Button>
                  </div>
                  <div className="space-y-2">
                    <label className="block text-xs text-muted-foreground">
                      Дата и время (МСК)
                      <Input
                        type="datetime-local"
                        value={interviewLocal}
                        onChange={(e) => setInterviewLocal(e.target.value)}
                        className="mt-1"
                      />
                    </label>
                    <Input
                      value={interviewNote}
                      onChange={(e) => setInterviewNote(e.target.value)}
                      placeholder="Комментарий кандидату (необязательно)"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={saving || !interviewLocal}
                      onClick={() =>
                        void patchCandidate(
                          selected.id,
                          {
                            action: "invite",
                            interviewAt: fromMskDatetimeLocal(interviewLocal),
                            interviewNote,
                            notifyTelegram: true,
                          },
                          "Приглашение отправлено",
                        )
                      }
                    >
                      <CheckCircle2 className="mr-1.5 size-4" />
                      Пригласить в Telegram
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={saving}
                      onClick={() =>
                        void patchCandidate(
                          selected.id,
                          { action: "reject", notifyTelegram: true },
                          "Отказ отправлен",
                        )
                      }
                    >
                      <XCircle className="mr-1.5 size-4" />
                      Отказ в Telegram
                    </Button>
                  </div>
                </div>
              )}

              {/* Заметки */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-muted-foreground">
                  Заметки руководителя
                  <Textarea
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Впечатления со звонка или собеседования..."
                    rows={3}
                    className="mt-1"
                    disabled={!canEdit}
                  />
                </label>
                {canEdit && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={saving}
                    onClick={() =>
                      void patchCandidate(
                        selected.id,
                        { action: "notes", notes: notesDraft },
                        "Заметка сохранена",
                      )
                    }
                  >
                    Сохранить заметку
                  </Button>
                )}
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
