import { assignedOutlet } from "../auth/outlet-scope";
import { db } from "../db";
import { audit } from "../audit";
import { assertEntity, assertPerm, type AuthCtx } from "../auth/context";
import { notFound } from "../errors";
import { diff, serialize, toDb } from "./common";
import type { legalEntitySchema, outletSchema } from "@/lib/schemas";
import type { z } from "zod";

export async function listLegalEntities(ctx: AuthCtx) {
  assertPerm(ctx, "dashboard.view");
  return serialize(await db.legalEntity.findMany({ where: { id: { in: ctx.legalEntityIds } }, orderBy: { createdAt: "asc" } }));
}

export async function createLegalEntity(ctx: AuthCtx, input: z.infer<typeof legalEntitySchema>) {
  assertPerm(ctx, "settings.manage");
  const e = await db.legalEntity.create({ data: input });
  await audit(ctx, "legal_entity.created", "legal_entity", e.id, { summary: e.name, after: e });
  return serialize(e);
}

export async function updateLegalEntity(ctx: AuthCtx, id: string, input: z.infer<typeof legalEntitySchema>) {
  assertPerm(ctx, "settings.manage");
  assertEntity(ctx, id);
  const before = await db.legalEntity.findUnique({ where: { id } });
  if (!before) throw notFound();
  const after = await db.legalEntity.update({ where: { id }, data: input });
  await audit(ctx, "legal_entity.updated", "legal_entity", id, { summary: after.name, ...diff(before, after) });
  return serialize(after);
}

export async function listOutlets(ctx: AuthCtx) {
  assertPerm(ctx, "dashboard.view");
  const point = await assignedOutlet(ctx);
  return serialize(await db.outlet.findMany({ where: { id: point?.id, legalEntityId: { in: ctx.legalEntityIds } }, orderBy: { createdAt: "asc" } }));
}

export async function createOutlet(ctx: AuthCtx, input: z.infer<typeof outletSchema>) {
  assertPerm(ctx, "settings.manage");
  assertEntity(ctx, input.legalEntityId);
  const o = await db.outlet.create({ data: toDb(input) });
  await audit(ctx, "outlet.created", "outlet", o.id, { summary: o.name, after: o });
  return serialize(o);
}

export async function updateOutlet(ctx: AuthCtx, id: string, input: z.infer<typeof outletSchema>) {
  assertPerm(ctx, "settings.manage");
  const before = await db.outlet.findUnique({ where: { id } });
  if (!before) throw notFound();
  assertEntity(ctx, before.legalEntityId);
  assertEntity(ctx, input.legalEntityId);
  const after = await db.outlet.update({ where: { id }, data: toDb(input) });
  await audit(ctx, "outlet.updated", "outlet", id, { summary: after.name, ...diff(before, after) });
  return serialize(after);
}
