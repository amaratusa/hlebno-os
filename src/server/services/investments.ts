import { db } from "../db";
import { audit } from "../audit";
import { assertEntity, assertPerm, type AuthCtx } from "../auth/context";
import { notFound } from "../errors";
import { asInput, diff, serialize, toDb } from "./common";
import { checkShares, participantFigures } from "@/lib/calc/investments";
import { toKop } from "@/lib/money";
import { contributionSchema, loanSchema, participantSchema, payoutSchema, repaymentSchema } from "@/lib/schemas";
import type { z } from "zod";

const include = {
  contributions: { orderBy: { date: "asc" } },
  loans: { include: { repayments: { orderBy: { date: "asc" } } }, orderBy: { issuedAt: "asc" } },
  payouts: { orderBy: { date: "asc" } },
} as const;

type Full = NonNullable<Awaited<ReturnType<typeof loadFull>>>;
function loadFull(id: string) {
  return db.participant.findUnique({ where: { id }, include });
}

function figures(p: Full) {
  return participantFigures(
    p.contributions.map((c) => ({ type: c.type, purpose: c.purpose, amountKop: toKop(c.amountKop), status: c.status, valuationAgreed: c.valuationAgreed })),
    p.loans.map((l) => ({ principalKop: toKop(l.principalKop), status: l.status, repayments: l.repayments.map((r) => ({ amountKop: toKop(r.amountKop), kind: r.kind, status: r.status })) })),
    p.payouts.map((x) => ({ type: x.type, amountKop: toKop(x.amountKop), status: x.status })),
  );
}

export async function overview(ctx: AuthCtx) {
  assertPerm(ctx, "investments.view");
  const participants = await db.participant.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds } }, include, orderBy: { createdAt: "asc" } });
  const rows = participants.map((p) => ({ ...serialize(p), figures: figures(p) }));
  const totals = rows.reduce(
    (acc, r) => {
      for (const k of Object.keys(acc) as (keyof typeof acc)[]) acc[k] += r.figures[k];
      return acc;
    },
    { charterPaid: 0, investmentsPaid: 0, contributionsPlanned: 0, loansIssued: 0, loansOutstanding: 0, interestPaid: 0, dividendsPaid: 0, returnsPaid: 0, payoutsPlanned: 0, unvaluedNonCash: 0, loansRepaid: 0 },
  );
  const history = participants
    .flatMap((p) => [
      ...p.contributions.map((c) => ({ id: c.id, date: c.date, participant: p.displayName, kind: "contribution" as const, type: c.type, amountKop: c.amountKop, status: c.status })),
      ...p.loans.map((l) => ({ id: l.id, date: l.issuedAt, participant: p.displayName, kind: "loan" as const, type: "LOAN", amountKop: l.principalKop, status: l.status })),
      ...p.loans.flatMap((l) => l.repayments.map((r) => ({ id: r.id, date: r.date, participant: p.displayName, kind: "repayment" as const, type: r.kind, amountKop: r.amountKop, status: r.status }))),
      ...p.payouts.map((x) => ({ id: x.id, date: x.date, participant: p.displayName, kind: "payout" as const, type: x.type, amountKop: x.amountKop, status: x.status })),
    ])
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  return { participants: rows, totals, shares: checkShares(participants.map((p) => p.shareBp)), history: serialize(history) };
}

export async function getParticipant(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "investments.view");
  const p = await loadFull(id);
  if (!p) throw notFound("Участник не найден");
  assertEntity(ctx, p.legalEntityId);
  const attachments = await db.attachment.findMany({ where: { entityType: "participant", entityId: id }, orderBy: { createdAt: "desc" } });
  return { participant: serialize(p), figures: figures(p), attachments: serialize(attachments) };
}

export async function createParticipant(ctx: AuthCtx, input: z.infer<typeof participantSchema>) {
  assertPerm(ctx, "investments.edit");
  assertEntity(ctx, input.legalEntityId);
  const p = await db.participant.create({ data: toDb(input) });
  await audit(ctx, "participant.created", "participant", p.id, { summary: p.displayName, after: p });
  return serialize(p);
}

const P_KEYS = Object.keys(participantSchema.shape);
export async function updateParticipant(ctx: AuthCtx, id: string, patch: Record<string, unknown>) {
  assertPerm(ctx, "investments.edit");
  const before = await db.participant.findUnique({ where: { id } });
  if (!before) throw notFound("Участник не найден");
  assertEntity(ctx, before.legalEntityId);
  const input = participantSchema.parse({ ...asInput(before, P_KEYS), ...patch });
  assertEntity(ctx, input.legalEntityId);
  const after = await db.participant.update({ where: { id }, data: toDb(input) });
  await audit(ctx, "participant.updated", "participant", id, { summary: after.displayName, ...diff(before, after) });
  return serialize(after);
}

export async function deleteParticipant(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "investments.edit");
  const before = await loadFull(id);
  if (!before) throw notFound("Участник не найден");
  assertEntity(ctx, before.legalEntityId);
  await db.participant.delete({ where: { id } });
  await audit(ctx, "participant.deleted", "participant", id, { summary: before.displayName, before });
  return { ok: true };
}

async function ownerOf(ctx: AuthCtx, participantId: string) {
  assertPerm(ctx, "investments.edit");
  const p = await db.participant.findUnique({ where: { id: participantId } });
  if (!p) throw notFound("Участник не найден");
  assertEntity(ctx, p.legalEntityId);
  return p;
}

// Унифицированные операции с вложенными сущностями участника.
type Kind = "contribution" | "loan" | "payout";
const schemas = { contribution: contributionSchema, loan: loanSchema, payout: payoutSchema } as const;

function model(kind: Kind) {
  return { contribution: db.contribution, loan: db.participantLoan, payout: db.payout }[kind] as unknown as {
    create(a: unknown): Promise<Record<string, unknown> & { id: string }>;
    findUnique(a: unknown): Promise<(Record<string, unknown> & { id: string; participantId: string }) | null>;
    update(a: unknown): Promise<Record<string, unknown> & { id: string }>;
    delete(a: unknown): Promise<unknown>;
  };
}

export async function createOperation(ctx: AuthCtx, kind: Kind, participantId: string, input: Record<string, unknown>) {
  const p = await ownerOf(ctx, participantId);
  const row = await model(kind).create({ data: { ...toDb(input), participantId } });
  await audit(ctx, `${kind}.created`, kind, row.id, { summary: p.displayName, after: row });
  return serialize(row);
}

export async function updateOperation(ctx: AuthCtx, kind: Kind, id: string, patch: Record<string, unknown>) {
  const before = await model(kind).findUnique({ where: { id } });
  if (!before) throw notFound();
  const p = await ownerOf(ctx, before.participantId);
  const schema = schemas[kind];
  const input = schema.parse({ ...asInput(before, Object.keys(schema.shape)), ...patch });
  const after = await model(kind).update({ where: { id }, data: toDb(input as Record<string, unknown>) });
  await audit(ctx, `${kind}.updated`, kind, id, { summary: p.displayName, ...diff(before, after) });
  return serialize(after);
}

export async function deleteOperation(ctx: AuthCtx, kind: Kind, id: string) {
  const before = await model(kind).findUnique({ where: { id } });
  if (!before) throw notFound();
  const p = await ownerOf(ctx, before.participantId);
  await model(kind).delete({ where: { id } });
  await audit(ctx, `${kind}.deleted`, kind, id, { summary: p.displayName, before });
  return { ok: true };
}

export async function createRepayment(ctx: AuthCtx, loanId: string, input: z.infer<typeof repaymentSchema>) {
  const loan = await db.participantLoan.findUnique({ where: { id: loanId } });
  if (!loan) throw notFound("Заём не найден");
  const p = await ownerOf(ctx, loan.participantId);
  const r = await db.loanRepayment.create({ data: { ...toDb(input), loanId } });
  await audit(ctx, "repayment.created", "repayment", r.id, { summary: p.displayName, after: r });
  return serialize(r);
}

export async function deleteRepayment(ctx: AuthCtx, id: string) {
  const r = await db.loanRepayment.findUnique({ where: { id }, include: { loan: true } });
  if (!r) throw notFound();
  const p = await ownerOf(ctx, r.loan.participantId);
  await db.loanRepayment.delete({ where: { id } });
  await audit(ctx, "repayment.deleted", "repayment", id, { summary: p.displayName, before: { ...r, loan: undefined } });
  return { ok: true };
}
