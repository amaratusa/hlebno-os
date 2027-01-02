import "server-only";
import { db } from "@/server/db";
import type { AuthCtx } from "@/server/auth/context";
import {
  getJobsBotUsername,
  getJobsTopicUrl,
  postOrUpdateCandidateGroupCard,
  sendCandidateInvitation,
  sendCandidateRejection,
} from "@/server/site/jobs-bot";

export type CandidateStatus = "NEW" | "INVITED" | "INTERNSHIP" | "REJECTED";

export interface CandidateItem {
  id: string;
  number: number;
  tgChatId: string;
  tgUsername: string | null;
  tgFirstName: string | null;
  source: string;
  vacancy: string | null;
  name: string | null;
  phone: string | null;
  experience: string | null;
  schedule: string | null;
  startWhen: string | null;
  about: string | null;
  hasResume: boolean;
  resumeFileKind: string | null;
  consentGiven: boolean;
  consentAt: string | null;
  status: string;
  interviewAt: string | null;
  interviewNote: string | null;
  notes: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  submittedAt: string | null;
  createdAt: string;
}

export interface SourceStat {
  source: string;
  total: number;
  invited: number;
  internship: number;
}

export interface CandidatesDashboardData {
  botUsername: string;
  topicUrl: string | null;
  counts: {
    ALL: number;
    NEW: number;
    INVITED: number;
    INTERNSHIP: number;
    REJECTED: number;
  };
  sourceStats: SourceStat[];
  sources: string[];
  candidates: CandidateItem[];
}

function serializeCandidate(c: {
  id: string;
  number: number;
  tgChatId: string;
  tgUsername: string | null;
  tgFirstName: string | null;
  source: string | null;
  vacancy: string | null;
  name: string | null;
  phone: string | null;
  experience: string | null;
  schedule: string | null;
  startWhen: string | null;
  about: string | null;
  resumeFileId: string | null;
  resumeFileKind: string | null;
  consentGiven: boolean;
  consentAt: Date | null;
  status: string;
  interviewAt: Date | null;
  interviewNote: string | null;
  notes: string | null;
  decidedByName: string | null;
  decidedAt: Date | null;
  submittedAt: Date | null;
  createdAt: Date;
}): CandidateItem {
  return {
    id: c.id,
    number: c.number,
    tgChatId: c.tgChatId,
    tgUsername: c.tgUsername,
    tgFirstName: c.tgFirstName,
    source: c.source?.trim() || "direct",
    vacancy: c.vacancy,
    name: c.name,
    phone: c.phone,
    experience: c.experience,
    schedule: c.schedule,
    startWhen: c.startWhen,
    about: c.about,
    hasResume: Boolean(c.resumeFileId),
    resumeFileKind: c.resumeFileKind,
    consentGiven: c.consentGiven,
    consentAt: c.consentAt ? c.consentAt.toISOString() : null,
    status: c.status,
    interviewAt: c.interviewAt ? c.interviewAt.toISOString() : null,
    interviewNote: c.interviewNote,
    notes: c.notes,
    decidedByName: c.decidedByName,
    decidedAt: c.decidedAt ? c.decidedAt.toISOString() : null,
    submittedAt: c.submittedAt ? c.submittedAt.toISOString() : null,
    createdAt: c.createdAt.toISOString(),
  };
}

export async function getCandidatesDashboard(
  _ctx: AuthCtx,
  filters?: { status?: string; vacancy?: string; source?: string; q?: string },
): Promise<CandidatesDashboardData> {
  const [allSubmitted, topicUrl] = await Promise.all([
    db.jobCandidate.findMany({
      where: { status: { not: "DRAFT" } },
      orderBy: [{ submittedAt: "desc" }, { createdAt: "desc" }],
    }),
    getJobsTopicUrl(),
  ]);

  const counts = {
    ALL: allSubmitted.length,
    NEW: 0,
    INVITED: 0,
    INTERNSHIP: 0,
    REJECTED: 0,
  };

  const sourceMap = new Map<string, SourceStat>();
  for (const c of allSubmitted) {
    if (c.status === "NEW") counts.NEW++;
    else if (c.status === "INVITED") counts.INVITED++;
    else if (c.status === "INTERNSHIP") counts.INTERNSHIP++;
    else if (c.status === "REJECTED") counts.REJECTED++;

    const src = c.source?.trim() || "direct";
    const stat = sourceMap.get(src) ?? { source: src, total: 0, invited: 0, internship: 0 };
    stat.total++;
    if (c.status === "INVITED" || c.status === "INTERNSHIP") stat.invited++;
    if (c.status === "INTERNSHIP") stat.internship++;
    sourceMap.set(src, stat);
  }

  const sourceStats = Array.from(sourceMap.values()).sort((a, b) => b.total - a.total || a.source.localeCompare(b.source));
  const sources = sourceStats.map((s) => s.source);

  const statusFilter = filters?.status && filters.status !== "ALL" ? filters.status : null;
  const vacancyFilter = filters?.vacancy && filters.vacancy !== "ALL" ? filters.vacancy : null;
  const sourceFilter = filters?.source && filters.source !== "ALL" ? filters.source : null;
  const q = filters?.q?.trim().toLowerCase() || null;

  const filtered = allSubmitted.filter((c) => {
    if (statusFilter && c.status !== statusFilter) return false;
    if (vacancyFilter && c.vacancy !== vacancyFilter) return false;
    if (sourceFilter && (c.source?.trim() || "direct") !== sourceFilter) return false;
    if (q) {
      const hay = [
        String(c.number),
        c.name,
        c.phone,
        c.tgUsername,
        c.source,
        c.about,
        c.notes,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    botUsername: getJobsBotUsername(),
    topicUrl,
    counts,
    sourceStats,
    sources,
    candidates: filtered.map(serializeCandidate),
  };
}

export async function updateCandidateAction(
  ctx: AuthCtx,
  id: string,
  input: {
    action?: "status" | "notes" | "invite" | "reject";
    status?: CandidateStatus;
    notes?: string;
    interviewAt?: string;
    interviewNote?: string;
    notifyTelegram?: boolean;
  },
): Promise<{ candidate: CandidateItem; telegramSent: boolean | null }> {
  const existing = await db.jobCandidate.findUnique({ where: { id } });
  if (!existing) {
    throw new Error("Кандидат не найден");
  }

  let telegramSent: boolean | null = null;
  const actorName = ctx.user.name || ctx.user.email;

  if (input.action === "invite") {
    if (!input.interviewAt) {
      throw new Error("Укажите дату и время собеседования");
    }
    const interviewDate = new Date(input.interviewAt);
    if (Number.isNaN(interviewDate.getTime())) {
      throw new Error("Некорректная дата собеседования");
    }
    const updated = await db.jobCandidate.update({
      where: { id },
      data: {
        status: "INVITED",
        interviewAt: interviewDate,
        interviewNote: input.interviewNote?.trim() || null,
        decidedByName: actorName,
        decidedAt: new Date(),
      },
    });
    if (input.notifyTelegram !== false) {
      telegramSent = await sendCandidateInvitation(updated, interviewDate, input.interviewNote);
    }
    await postOrUpdateCandidateGroupCard(updated);
    return { candidate: serializeCandidate(updated), telegramSent };
  }

  if (input.action === "reject") {
    const updated = await db.jobCandidate.update({
      where: { id },
      data: {
        status: "REJECTED",
        decidedByName: actorName,
        decidedAt: new Date(),
      },
    });
    if (input.notifyTelegram !== false) {
      telegramSent = await sendCandidateRejection(updated);
    }
    await postOrUpdateCandidateGroupCard(updated);
    return { candidate: serializeCandidate(updated), telegramSent };
  }

  const data: Record<string, unknown> = {};
  if (input.status && ["NEW", "INVITED", "INTERNSHIP", "REJECTED"].includes(input.status)) {
    data.status = input.status;
    data.decidedByName = actorName;
    data.decidedAt = new Date();
  }
  if (typeof input.notes === "string") {
    data.notes = input.notes.trim() || null;
  }

  const updated = await db.jobCandidate.update({
    where: { id },
    data,
  });

  if (data.status) {
    await postOrUpdateCandidateGroupCard(updated);
  }

  return { candidate: serializeCandidate(updated), telegramSent };
}
