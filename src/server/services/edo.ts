import { isPurchaseReceiptComplete } from "@/lib/calc/purchase-receipt";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { db } from "../db";
import { audit } from "../audit";
import { findSameEdoDocument, lockEdoIdentity } from "./edo-identity";
import { assertEntity, assertPerm, can, type AuthCtx } from "../auth/context";
import { assignedOutlet, assertOutlet } from "../auth/outlet-scope";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { serialize } from "./common";
import { logSync } from "../integrations/http";
import { EDO_ADAPTERS, SELECTABLE_OPERATORS, currentAdapter, currentOperatorId } from "../edo";
import { EdoAdapterError, type EdoAdapter, type EdoOperatorId } from "../edo/adapter";
import { buildUpdXml, parseUpd, UpdParseError, type ParsedUpd } from "@/lib/edo/upd";
import { compareDocument, lineKeys, normalizeName, suggestItems, toItemUnits, type Discrepancy } from "@/lib/edo/match";
import { decodeXmlBytes, normalizeXmlDeclaration } from "@/lib/edo/xml";
import { parseDateOnly, todayMsk } from "@/lib/dates";
import type { edoIncomingSchema, edoMapLineSchema, edoPatchSchema, edoReasonSchema, edoReceiptSchema, edoSettingsSchema, edoSignSchema } from "@/lib/schemas-edo";

const MAX_XML_BYTES = 2 * 1024 * 1024;
const OPEN_ORDER = ["APPROVED", "SENT"] as const;

// ───────────────────────── Доступ (по юрлицам и точке) ─────────────────────────

/** Назначение сотрудника и ограничение кассовой сессии проверяются одновременно. */
async function scopedOutlet(ctx: AuthCtx): Promise<string | null> {
  const assigned = await assignedOutlet(ctx);
  const fixed = ctx.posSessionOutletId ?? ctx.terminal?.outletId ?? null;
  if (assigned && fixed && fixed !== assigned.id) throw forbidden("Доступна только назначенная точка");
  return assigned?.id ?? fixed;
}

export function canSyncEdo(ctx: AuthCtx) {
  return can(ctx, "edo.edit") && ctx.user.role !== "OUTLET_MANAGER" && !ctx.posSessionOutletId && !ctx.terminal?.outletId;
}

const docInclude = {
  lines: { orderBy: { lineNo: "asc" as const }, include: { stockItem: { select: { id: true, name: true, unit: true } } } },
  supplier: { select: { id: true, name: true, inn: true } },
  outlet: { select: { id: true, name: true } },
  legalEntity: { select: { id: true, name: true, inn: true } },
};

async function loadDoc(ctx: AuthCtx, id: string) {
  const doc = await db.edoDocument.findUnique({ where: { id }, include: docInclude });
  if (!doc) throw notFound("Документ не найден");
  await assertOutlet(ctx, doc.outletId, doc.legalEntityId);
  return doc;
}

// ───────────────────────── Настройки ─────────────────────────

async function vatInCost(): Promise<boolean> {
  const s = await db.appSetting.findUnique({ where: { key: "edo.vatInCost" } });
  return s?.value === false ? false : true;
}

export async function getEdoSettings(ctx: AuthCtx) {
  assertPerm(ctx, "integrations.manage");
  const operator = await currentOperatorId();
  const adapters = await Promise.all((Object.values(EDO_ADAPTERS)).map(async (a) => ({ id: a.id, title: a.title, emulated: a.emulated, selectable: SELECTABLE_OPERATORS.includes(a.id), status: await a.status() })));
  return { operator, vatInCost: await vatInCost(), adapters, selectable: SELECTABLE_OPERATORS };
}

export async function updateEdoSettings(ctx: AuthCtx, input: z.infer<typeof edoSettingsSchema>) {
  assertPerm(ctx, "integrations.manage");
  if (input.operator && !SELECTABLE_OPERATORS.includes(input.operator)) throw badRequest("Этот оператор пока недоступен: адаптер ещё не реализован");
  const before = { operator: await currentOperatorId(), vatInCost: await vatInCost() };
  if (input.operator) await db.appSetting.upsert({ where: { key: "edo.operator" }, create: { key: "edo.operator", value: input.operator }, update: { value: input.operator } });
  if (input.vatInCost !== undefined) await db.appSetting.upsert({ where: { key: "edo.vatInCost" }, create: { key: "edo.vatInCost", value: input.vatInCost }, update: { value: input.vatInCost } });
  const after = { operator: await currentOperatorId(), vatInCost: await vatInCost() };
  await audit(ctx, "edo.settings", "edo", null, { summary: "Настройки ЭДО", before, after });
  return getEdoSettings(ctx);
}

// ───────────────────────── Получение документов ─────────────────────────

const effPrice = (l: { qtyMilli: number; priceKop: number | bigint; totalKop: number | bigint }, withVat: boolean) =>
  withVat ? Math.round((Number(l.totalKop) * 1000) / l.qtyMilli) : Number(l.priceKop);

async function resolveBuyer(parsed: ParsedUpd): Promise<{ entityId: string; warning?: string } | null> {
  const entities = await db.legalEntity.findMany({ select: { id: true, inn: true, name: true }, orderBy: { createdAt: "asc" } });
  const byInn = parsed.buyer?.inn ? entities.find((e) => e.inn === parsed.buyer!.inn) : undefined;
  if (byInn) return { entityId: byInn.id };
  if (entities.length === 1) {
    const e = entities[0];
    return { entityId: e.id, warning: parsed.buyer?.inn && e.inn ? `ИНН покупателя в документе (${parsed.buyer.inn}) не совпадает с ИНН юрлица «${e.name}» (${e.inn}).` : undefined };
  }
  return null;
}

type Tx = Pick<typeof db, "stockItem" | "edoItemMapping" | "supplier" | "purchaseOrder" | "outlet">;

/** Привязывает строки УПД к складу: сначала запомненные соответствия, затем точное совпадение названия (если оно единственное). */
async function autoMap(tx: Tx, sellerInn: string | null, lines: { code: string | null; name: string }[]): Promise<(string | null)[]> {
  const mappings = sellerInn ? await tx.edoItemMapping.findMany({ where: { sellerInn }, include: { stockItem: { select: { id: true, isArchived: true } } } }) : [];
  const byKey = new Map(mappings.filter((m) => !m.stockItem.isArchived).map((m) => [m.lineKey, m.stockItemId]));
  const items = await tx.stockItem.findMany({ where: { isArchived: false }, select: { id: true, name: true } });
  const byName = new Map<string, string[]>();
  for (const it of items) byName.set(normalizeName(it.name), [...(byName.get(normalizeName(it.name)) ?? []), it.id]);
  return lines.map((l) => {
    for (const k of lineKeys(l.code, l.name)) if (byKey.has(k)) return byKey.get(k)!;
    const same = byName.get(normalizeName(l.name));
    return same?.length === 1 ? same[0] : null;
  });
}

async function importParsed(ctx: AuthCtx, operator: "EMULATOR" | "DIADOC" | "SABY" | "FILE", externalId: string, xml: string, parsed: ParsedUpd, receivedAt: Date): Promise<{ id: string } | { skipped: string }> {
  const buyer = await resolveBuyer(parsed);
  if (!buyer) return { skipped: "Не удалось определить юрлицо-покупателя по ИНН" };
  assertEntity(ctx, buyer.entityId);
  const own = await scopedOutlet(ctx);
  if (own) await assertOutlet(ctx, own, buyer.entityId);
  const inn = parsed.seller.inn;
  const supplier = inn ? await db.supplier.findFirst({ where: { inn, status: { not: "ARCHIVED" } }, orderBy: { createdAt: "asc" } }) : null;
  const mapped = await autoMap(db, inn, parsed.lines);
  const warnings = [...parsed.warnings, ...(buyer.warning ? [buyer.warning] : [])];
  if (!supplier) warnings.push(inn ? `Поставщик с ИНН ${inn} не найден в справочнике.` : "Поставщик не определён.");

  // Заявка: открытые заявки этого поставщика с пересекающимися позициями.
  let orderId: string | null = null;
  let outletId: string | null = null;
  if (supplier) {
    const ids = mapped.filter((x): x is string => !!x);
    const orders = ids.length
      ? await db.purchaseOrder.findMany({ where: { supplierId: supplier.id, legalEntityId: buyer.entityId, status: { in: [...OPEN_ORDER] }, ...(own ? { warehouse: { outletId: own } } : {}), lines: { some: { itemId: { in: ids } } } }, include: { lines: true, warehouse: { select: { outletId: true } } } })
      : [];
    const scored = orders.map((o) => ({ o, overlap: o.lines.filter((l) => ids.includes(l.itemId)).length })).sort((a, b) => b.overlap - a.overlap || b.o.number - a.o.number);
    if (scored.length && (scored.length === 1 || scored[0].overlap > scored[1].overlap)) {
      orderId = scored[0].o.id;
      outletId = scored[0].o.warehouse.outletId;
    }
  }
  if (own && outletId !== own) {
    throw forbidden("Для загрузки нужна однозначная заявка своей точки. Документ без заявки загружает руководитель.");
  }
  if (!outletId) {
    const outlets = await db.outlet.findMany({ where: { legalEntityId: buyer.entityId }, select: { id: true }, take: 2 });
    if (outlets.length === 1) outletId = outlets[0].id;
  }
  try {
    const identity = { legalEntityId: buyer.entityId, sellerInn: inn, sellerKpp: parsed.seller.kpp, sellerName: parsed.seller.name, number: parsed.number, docDate: parseDateOnly(parsed.date) };
    return await db.$transaction(async (tx) => {
      await lockEdoIdentity(tx, identity);
      if (await findSameEdoDocument(tx, identity)) return { skipped: "duplicate" };
      const doc = await tx.edoDocument.create({
        data: {
          operator, externalId, legalEntityId: buyer.entityId, outletId, supplierId: supplier?.id ?? null, purchaseOrderId: orderId,
          sellerName: parsed.seller.name, sellerInn: inn, sellerKpp: parsed.seller.kpp, buyerName: parsed.buyer?.name ?? null, buyerInn: parsed.buyer?.inn ?? null,
          number: parsed.number, docDate: parseDateOnly(parsed.date), totalNetKop: BigInt(parsed.totalNetKop), vatKop: BigInt(parsed.vatKop), totalKop: BigInt(parsed.totalKop),
          xml, warnings: warnings as never, emulated: operator === "EMULATOR", receivedFromOperatorAt: receivedAt,
          lines: {
            create: parsed.lines.map((l, i) => ({
              lineNo: l.lineNo, name: l.name, code: l.code, unit: l.unit, qtyMilli: l.qtyMilli, priceKop: BigInt(l.priceKop), netKop: BigInt(l.netKop), vatRate: l.vatRate,
              vatKop: BigInt(l.vatKop), totalKop: BigInt(l.totalKop), markingCodes: l.markingCodes, markingQty: l.markingQty, gtin: l.gtin, stockItemId: mapped[i],
            })),
          },
        },
      });
      return { id: doc.id };
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { skipped: "duplicate" };
    throw e;
  }
}

/** Забрать новые входящие у оператора. Загружаются все новые документы; список видит только то, что доступно пользователю. */
export async function syncEdo(ctx: AuthCtx) {
  if (!canSyncEdo(ctx)) throw forbidden("Общий входящий ЭДО получает только руководитель с доступом ко всем точкам");
  const adapter = await currentAdapter();
  let remote;
  try {
    remote = await adapter.listIncoming();
  } catch (e) {
    const msg = e instanceof EdoAdapterError ? e.message : `Оператор не ответил: ${e instanceof Error ? e.message : String(e)}`;
    await logSync("edo", "sync", "ERROR", msg);
    throw badRequest(msg);
  }
  const have = new Set((await db.edoDocument.findMany({ where: { operator: adapter.id }, select: { externalId: true } })).map((d) => d.externalId));
  const result = { operator: adapter.id, emulated: adapter.emulated, checked: remote.length, imported: 0, errors: [] as { externalId: string; message: string }[] };
  for (const r of remote) {
    if (have.has(r.externalId)) continue;
    try {
      const xml = normalizeXmlDeclaration(await adapter.downloadXml(r.externalId));
      const parsed = parseUpd(xml);
      const out = await importParsed(ctx, adapter.id, r.externalId, xml, parsed, r.receivedAt);
      if ("id" in out) {
        result.imported++;
        // Документ уже обработан у оператора (например, подписан в его кабинете) — отражаем статус.
        if (r.status !== "NEW") await db.edoDocument.update({ where: { id: out.id }, data: { status: r.status, decidedAt: new Date(), emulated: adapter.emulated } });
      } else if (out.skipped !== "duplicate") result.errors.push({ externalId: r.externalId, message: out.skipped });
    } catch (e) {
      result.errors.push({ externalId: r.externalId, message: e instanceof UpdParseError || e instanceof EdoAdapterError ? e.message : "Не удалось обработать документ" });
    }
  }
  await logSync("edo", "sync", result.errors.length ? "ERROR" : "OK", `${adapter.title}: новых ${result.imported}, ошибок ${result.errors.length}`, result);
  await audit(ctx, "edo.synced", "edo", null, { summary: `${adapter.title}: получено документов ${result.imported}` });
  return result;
}

/** Ручная загрузка файла УПД (XML ФНС), скачанного из кабинета оператора или присланного поставщиком. */
export async function uploadEdoFile(ctx: AuthCtx, form: FormData) {
  assertPerm(ctx, "edo.edit");
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Прикрепите XML-файл УПД");
  if (file.size > MAX_XML_BYTES) throw badRequest("Файл больше 2 МБ");
  let parsed: ParsedUpd, xml: string;
  try {
    xml = normalizeXmlDeclaration(decodeXmlBytes(new Uint8Array(await file.arrayBuffer())));
    parsed = parseUpd(xml);
  } catch (e) {
    throw badRequest(e instanceof UpdParseError ? e.message : "Не удалось прочитать файл");
  }
  const { createHash } = await import("node:crypto");
  const externalId = createHash("sha256").update(xml).digest("hex").slice(0, 32);
  const out = await importParsed(ctx, "FILE", externalId, xml, parsed, new Date());
  if ("skipped" in out) throw (out.skipped === "duplicate" ? conflict("Этот документ уже загружен") : badRequest(out.skipped));
  await audit(ctx, "edo.uploaded", "edoDocument", out.id, { summary: `УПД №${parsed.number} от ${parsed.date} (${parsed.seller.name}), загружен файл` });
  return getEdoDocument(ctx, out.id);
}

// ───────────────────────── Просмотр ─────────────────────────

export async function listEdoDocuments(ctx: AuthCtx) {
  assertPerm(ctx, "edo.view");
  const own = await scopedOutlet(ctx);
  const rows = await db.edoDocument.findMany({
    where: { legalEntityId: { in: ctx.legalEntityIds }, ...(own ? { outletId: own } : {}) },
    include: { supplier: { select: { id: true, name: true } }, outlet: { select: { id: true, name: true } }, purchaseOrder: { select: { id: true, number: true, legalEntityId: true, warehouse: { select: { outletId: true } } } }, lines: { select: { stockItemId: true } } },
    orderBy: [{ receivedFromOperatorAt: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
  return rows.map((r) => {
    const order = r.purchaseOrder;
    const visible = order?.legalEntityId === r.legalEntityId && (!own || order.warehouse.outletId === own);
    return {
      ...serialize({ ...r, lines: undefined, xml: undefined, purchaseOrderId: visible ? order.id : null, purchaseOrder: visible ? { id: order.id, number: order.number } : null }),
      lineCount: r.lines.length, unmapped: r.lines.filter((l) => !l.stockItemId).length, hasWarnings: Array.isArray(r.warnings) && r.warnings.length > 0,
    };
  });
}

export async function edoOverview(ctx: AuthCtx) {
  assertPerm(ctx, "edo.view");
  const adapter = await currentAdapter();
  return { operator: adapter.id, title: adapter.title, emulated: adapter.emulated, status: await adapter.status() };
}

export async function getEdoDocument(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "edo.view");
  const doc = await loadDoc(ctx, id);
  const own = await scopedOutlet(ctx);
  const withVat = await vatInCost();
  const po = doc.purchaseOrderId ? await db.purchaseOrder.findFirst({ where: { id: doc.purchaseOrderId, legalEntityId: doc.legalEntityId, ...(own ? { warehouse: { outletId: own } } : {}) }, include: { lines: { include: { item: { select: { name: true } } } }, warehouse: { select: { id: true, name: true, outletId: true } } } }) : null;
  const itemUnits = new Map(doc.lines.filter((l) => l.stockItem).map((l) => [l.id, l.stockItem!.unit]));
  const pending = po?.lines.filter((line) => line.receivedMilli < line.qtyMilli);
  const orderLines = pending ? pending.map((l) => ({ itemId: l.itemId, itemName: l.item.name, qtyMilli: l.qtyMilli, receivedMilli: l.receivedMilli, priceKop: Number(l.priceKop) })) : null;
  const orderTotal = pending?.reduce((s, l) => s + Math.round(((l.qtyMilli - l.receivedMilli) * Number(l.priceKop)) / 1000), 0);
  // Уже принятый документ не сверяем с остатком заявки: он мог измениться после приёмки.
  const discrepancies: Discrepancy[] = doc.receivedAt ? [] : compareDocument(
    doc.lines.map((l) => ({ lineNo: l.lineNo, name: l.name, unit: l.unit, qtyMilli: l.qtyMilli, priceKop: effPrice(l, withVat), stockItemId: l.stockItemId, itemUnit: itemUnits.get(l.id) ?? null })),
    orderLines, orderTotal, Number(withVat ? doc.totalKop : doc.totalNetKop),
  );
  for (const w of Array.isArray(doc.warnings) ? (doc.warnings as string[]) : []) discrepancies.push({ kind: "warning", message: w, blocking: false });

  const [items, candidates, warehouses] = await Promise.all([
    db.stockItem.findMany({ where: { isArchived: false }, select: { id: true, name: true, unit: true }, orderBy: { name: "asc" } }),
    doc.supplierId
      ? db.purchaseOrder.findMany({ where: { supplierId: doc.supplierId, legalEntityId: doc.legalEntityId, status: { in: [...OPEN_ORDER] }, ...(own ? { warehouse: { outletId: own } } : {}) }, select: { id: true, number: true, date: true, status: true, warehouse: { select: { name: true, outletId: true } }, lines: { select: { qtyMilli: true, priceKop: true } } }, orderBy: { number: "desc" } })
      : Promise.resolve([]),
    db.warehouse.findMany({ where: { legalEntityId: doc.legalEntityId, isArchived: false, ...(own ? { outletId: own } : {}) }, select: { id: true, name: true, outletId: true }, orderBy: { name: "asc" } }),
  ]);
  const suggestions: Record<string, { id: string; name: string; unit: string }[]> = {};
  for (const l of doc.lines) if (!l.stockItemId) suggestions[l.id] = suggestItems(l.name, items);
  const blocking = discrepancies.some((d) => d.blocking);
  const open = doc.status === "NEW" || doc.status === "NEEDS_CLARIFICATION";
  return {
    doc: serialize({ ...doc, xml: undefined, purchaseOrderId: po?.id ?? null, purchaseOrder: po ? { id: po.id, number: po.number, status: po.status, warehouseId: po.warehouseId } : null }),
    emulated: doc.operator === "EMULATOR",
    vatInCost: withVat,
    discrepancies,
    items,
    candidates: serialize(candidates.map((o) => ({ id: o.id, number: o.number, date: o.date, status: o.status, warehouse: o.warehouse.name, totalKop: o.lines.reduce((s, l) => s + Math.round((l.qtyMilli * Number(l.priceKop)) / 1000), 0) }))),
    suggestions,
    warehouses,
    can: {
      edit: can(ctx, "edo.edit") && doc.status !== "REJECTED",
      sign: can(ctx, "edo.sign") && open,
      receive: can(ctx, "edo.edit") && doc.status !== "REJECTED" && !doc.receivedAt && !blocking,
      createSupplier: can(ctx, "suppliers.edit"),
      createItem: can(ctx, "warehouse.edit"),
    },
    manualDecision: doc.operator === "FILE",
  };
}

export async function downloadEdoXml(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "edo.view");
  const doc = await loadDoc(ctx, id);
  return { xml: doc.xml, fileName: `УПД ${doc.number} ${doc.docDate.toISOString().slice(0, 10)}` };
}

// ───────────────────────── Сопоставление ─────────────────────────

export async function mapEdoLine(ctx: AuthCtx, id: string, lineId: string, input: z.infer<typeof edoMapLineSchema>) {
  assertPerm(ctx, "edo.edit");
  const doc = await loadDoc(ctx, id);
  if (doc.status === "REJECTED") throw conflict("Документ отклонён");
  if (doc.receivedAt) throw conflict("Приёмка по документу уже создана: сопоставление менять нельзя");
  const line = doc.lines.find((l) => l.id === lineId);
  if (!line) throw notFound("Строка не найдена");
  let itemId = input.stockItemId ?? "";
  if (input.create) {
    assertPerm(ctx, "warehouse.edit");
    const unit = ({ "г": "кг", "мл": "л" } as Record<string, string>)[line.unit] ?? (["кг", "л", "шт", "упак"].includes(line.unit) ? line.unit : "шт");
    const conv = toItemUnits({ qtyMilli: line.qtyMilli, priceKop: effPrice(line, await vatInCost()), unit: line.unit }, unit);
    const created = await db.stockItem.create({ data: { name: line.name.slice(0, 200), sku: line.code, unit, kind: "RAW", costKop: conv ? BigInt(conv.priceKop) : null, supplierId: doc.supplierId } });
    itemId = created.id;
    await audit(ctx, "stockItem.created", "stockItem", created.id, { summary: `Позиция склада «${created.name}» создана из УПД №${doc.number}` });
  } else {
    const it = await db.stockItem.findUnique({ where: { id: itemId } });
    if (!it || it.isArchived) throw badRequest("Позиция склада не найдена");
  }
  await db.edoDocumentLine.update({ where: { id: lineId }, data: { stockItemId: itemId } });
  // Запоминаем соответствие для будущих документов этого поставщика и применяем его к одинаковым строкам этого документа.
  if (doc.sellerInn) {
    for (const key of lineKeys(line.code, line.name)) {
      await db.edoItemMapping.upsert({ where: { sellerInn_lineKey: { sellerInn: doc.sellerInn, lineKey: key } }, create: { sellerInn: doc.sellerInn, lineKey: key, stockItemId: itemId, createdById: ctx.user.id }, update: { stockItemId: itemId, createdById: ctx.user.id } });
    }
    const same = doc.lines.filter((l) => l.id !== lineId && !l.stockItemId && lineKeys(l.code, l.name).some((k) => lineKeys(line.code, line.name).includes(k)));
    for (const s of same) await db.edoDocumentLine.update({ where: { id: s.id }, data: { stockItemId: itemId } });
  }
  await audit(ctx, "edo.mapped", "edoDocument", id, { summary: `УПД №${doc.number}: строка ${line.lineNo} «${line.name}» → позиция склада` });
  return getEdoDocument(ctx, id);
}

export async function patchEdoDocument(ctx: AuthCtx, id: string, input: z.infer<typeof edoPatchSchema>) {
  assertPerm(ctx, "edo.edit");
  const doc = await loadDoc(ctx, id);
  if (doc.status === "REJECTED") throw conflict("Документ отклонён");
  if (doc.receivedAt) throw conflict("Приёмка по документу уже создана");
  const own = await scopedOutlet(ctx);
  if (own && input.outletId !== undefined) throw forbidden("Точку документа назначает руководитель");
  const linked = input.purchaseOrderId
    ? await db.purchaseOrder.findFirst({
        where: { id: input.purchaseOrderId, legalEntityId: doc.legalEntityId, ...(own ? { warehouse: { outletId: own } } : {}) },
        include: { warehouse: { select: { outletId: true } } },
      })
    : null;
  if (input.purchaseOrderId && !linked) throw notFound("Заявка не найдена");
  const data: Record<string, unknown> = {};
  if (input.supplierId !== undefined) {
    if (input.supplierId && !(await db.supplier.findUnique({ where: { id: input.supplierId } }))) throw badRequest("Поставщик не найден");
    data.supplierId = input.supplierId;
    if (input.supplierId !== doc.supplierId) data.purchaseOrderId = null;
  }
  if (input.createSupplier) {
    assertPerm(ctx, "suppliers.edit");
    const s = await db.supplier.create({ data: { name: doc.sellerName.slice(0, 200), inn: doc.sellerInn, kpp: doc.sellerKpp, status: "ACTIVE" } });
    data.supplierId = s.id;
    data.purchaseOrderId = null;
    await audit(ctx, "supplier.created", "supplier", s.id, { summary: `Поставщик «${s.name}» создан из УПД №${doc.number}` });
  }
  if (input.purchaseOrderId !== undefined) {
    if (input.purchaseOrderId) {
      const po = linked!;
      const supplierId = (data.supplierId as string | null | undefined) ?? doc.supplierId;
      if (po.supplierId !== supplierId) throw badRequest("Заявка другого поставщика");
      if (!OPEN_ORDER.includes(po.status as never)) throw badRequest("Привязать можно подтверждённую или отправленную заявку");
      data.purchaseOrderId = po.id;
      data.outletId = po.warehouse.outletId ?? doc.outletId;
    } else data.purchaseOrderId = null;
  }
  if (input.outletId !== undefined) {
    if (input.outletId) {
      const o = await db.outlet.findUnique({ where: { id: input.outletId } });
      if (!o || o.legalEntityId !== doc.legalEntityId) throw badRequest("Точка не относится к юрлицу документа");
    }
    data.outletId = input.outletId;
  }
  if (!Object.keys(data).length) return getEdoDocument(ctx, id);
  await db.edoDocument.update({ where: { id }, data: data as never });
  await audit(ctx, "edo.updated", "edoDocument", id, { summary: `УПД №${doc.number}: изменены связи`, before: { supplierId: doc.supplierId, purchaseOrderId: doc.purchaseOrderId, outletId: doc.outletId }, after: data });
  return getEdoDocument(ctx, id);
}

// ───────────────────────── Приёмка из УПД ─────────────────────────

export async function createReceiptFromEdo(ctx: AuthCtx, id: string, input: z.infer<typeof edoReceiptSchema>) {
  assertPerm(ctx, "edo.edit");
  const doc = await loadDoc(ctx, id);
  if (doc.status === "REJECTED") throw conflict("Документ отклонён: приёмку создать нельзя");
  if (doc.receivedAt) throw conflict("Приёмка по этому документу уже создана");
  const withVat = await vatInCost();
  const view = await getEdoDocument(ctx, id);
  if (view.discrepancies.some((d) => d.blocking)) throw badRequest("Сопоставьте все строки с позициями склада и проверьте единицы измерения");
  const soft = view.discrepancies.filter((d) => !d.blocking && d.kind !== "warning");
  if (soft.length && !input.acceptDiscrepancy) throw badRequest("Есть расхождения с заявкой: подтвердите приёмку по фактическому УПД", { discrepancies: soft.map((d) => d.message) });
  if (!doc.supplierId) throw badRequest("Поставщик не определён: найдите его в справочнике или создайте карточку");

  const po = doc.purchaseOrderId ? await db.purchaseOrder.findUnique({ where: { id: doc.purchaseOrderId }, include: { lines: true, warehouse: { select: { id: true, outletId: true, legalEntityId: true } } } }) : null;
  if (po && !OPEN_ORDER.includes(po.status as never)) throw conflict("Заявка уже принята или отменена: отвяжите её или выберите другую");
  let warehouse = po?.warehouse ?? null;
  if (!warehouse) {
    if (!input.warehouseId) throw badRequest("Выберите склад приёмки");
    warehouse = await db.warehouse.findUnique({ where: { id: input.warehouseId }, select: { id: true, outletId: true, legalEntityId: true } });
    if (!warehouse || warehouse.legalEntityId !== doc.legalEntityId) throw badRequest("Склад не относится к юрлицу документа");
  }
  const own = await scopedOutlet(ctx);
  if (own && warehouse.outletId !== own) throw forbidden("Доступна только назначенная точка");

  const itemIds = doc.lines.map((l) => l.stockItemId!);
  const items = new Map((await db.stockItem.findMany({ where: { id: { in: itemIds } } })).map((i) => [i.id, i]));
  const prepared = doc.lines.map((l) => {
    const item = items.get(l.stockItemId!);
    if (!item) throw badRequest("Строка УПД больше не сопоставлена с позицией склада");
    const conv = toItemUnits({ qtyMilli: l.qtyMilli, priceKop: effPrice(l, withVat), unit: l.unit }, item.unit);
    if (!conv || conv.qtyMilli <= 0) throw badRequest("Для приёмки требуется положительное количество в единицах склада");
    return { item, qtyMilli: conv.qtyMilli, priceKop: conv.priceKop };
  });
  if (!prepared.length) throw badRequest("В УПД нет позиций для приёмки");
  const when = new Date();
  const label = `УПД №${doc.number} от ${doc.docDate.toISOString().slice(0, 10).split("-").reverse().join(".")}`;
  const result = await db.$transaction(async (tx) => {
    await lockEdoIdentity(tx, doc);
    if (await findSameEdoDocument(tx, doc, id)) throw conflict("По этому УПД уже есть приёмка из другой копии документа");
    const claim = await tx.edoDocument.updateMany({ where: { id, updatedAt: doc.updatedAt, receivedAt: null, status: { not: "REJECTED" } }, data: { receivedAt: when, receivedById: ctx.user.id, outletId: warehouse!.outletId ?? doc.outletId, purchaseOrderId: po?.id ?? null } });
    if (claim.count === 0) throw conflict("Приёмка уже создана или документ отклонён");
    let orderId = po?.id;
    let complete = true;
    if (po) {
      // Та же блокировка строки заявки, что и при обычной складской приёмке.
      const lock = await tx.purchaseOrder.updateMany({
        where: { id: po.id, warehouseId: warehouse!.id, legalEntityId: doc.legalEntityId, status: { in: [...OPEN_ORDER] } },
        data: { updatedAt: when },
      });
      if (!lock.count) throw conflict("Заявка больше недоступна для приёмки");
      const lines = await tx.purchaseOrderLine.findMany({ where: { orderId: po.id }, orderBy: { id: "asc" } });
      if (lines.length !== po.lines.length || lines.some((line) => {
        const before = po.lines.find((p) => p.id === line.id);
        return !before || line.receivedMilli !== before.receivedMilli || line.qtyMilli !== before.qtyMilli || line.priceKop !== before.priceKop;
      })) throw conflict("Заявка изменилась. Обновите УПД и повторите сверку");
      for (const p of prepared) {
        let unallocated = p.qtyMilli;
        for (const line of lines) {
          if (line.itemId !== p.item.id || unallocated <= 0) continue;
          const qty = Math.min(unallocated, Math.max(0, line.qtyMilli - line.receivedMilli));
          if (!qty) continue;
          await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { receivedMilli: { increment: qty }, priceKop: BigInt(p.priceKop) } });
          line.receivedMilli += qty;
          unallocated -= qty;
        }
        // Явно подтверждённые лишние позиции записываем отдельно, не увеличивая исходный заказ.
        if (unallocated > 0) {
          if (!input.acceptDiscrepancy) throw conflict("Количество превышает остаток заявки. Повторите сверку");
          await tx.purchaseOrderLine.create({ data: { orderId: po.id, itemId: p.item.id, qtyMilli: unallocated, receivedMilli: unallocated, priceKop: BigInt(p.priceKop) } });
        }
      }
      complete = isPurchaseReceiptComplete(lines);
      if (complete) await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: "RECEIVED", receivedAt: when } });
    } else {
      const created = await tx.purchaseOrder.create({
        data: {
          legalEntityId: doc.legalEntityId, supplierId: doc.supplierId!, warehouseId: warehouse!.id, status: "RECEIVED", date: parseDateOnly(todayMsk()),
          comment: `Создана автоматически из ${label} (ЭДО${doc.operator === "EMULATOR" ? ", эмулятор" : ""})`, approvedById: ctx.user.id, approvedAt: when, receivedAt: when, createdById: ctx.user.id,
          lines: { create: prepared.map((p) => ({ itemId: p.item.id, qtyMilli: p.qtyMilli, receivedMilli: p.qtyMilli, priceKop: BigInt(p.priceKop) })) },
        },
      });
      orderId = created.id;
      await tx.edoDocument.update({ where: { id }, data: { purchaseOrderId: created.id } });
    }
    for (const p of prepared) {
      await tx.stockMovement.create({
        data: { legalEntityId: doc.legalEntityId, warehouseId: warehouse!.id, itemId: p.item.id, type: "RECEIPT", qtyMilli: p.qtyMilli, unitCostKop: BigInt(p.priceKop), date: parseDateOnly(todayMsk()), purchaseOrderId: orderId, createdById: ctx.user.id, reason: `Приёмка по ${label} (ЭДО)` },
      });
      await tx.stockItem.update({ where: { id: p.item.id }, data: { costKop: BigInt(p.priceKop) } });
    }
    return { orderId: orderId!, complete };
  });
  await audit(ctx, "edo.received", "edoDocument", id, { summary: `${label}: ${result.complete ? "полная" : "частичная"} приёмка на склад, ${prepared.length} поз.${soft.length ? `, расхождений принято: ${soft.length}` : ""}`, after: { purchaseOrderId: result.orderId, complete: result.complete, discrepancies: soft.map((d) => d.message) } });
  return getEdoDocument(ctx, id);
}

// ───────────────────────── Подписание, отклонение, уточнение ─────────────────────────

function adapterFor(op: EdoOperatorId | "FILE"): EdoAdapter | null {
  return op === "FILE" ? null : EDO_ADAPTERS[op];
}

async function decide(ctx: AuthCtx, id: string, action: "ACCEPTED" | "REJECTED" | "NEEDS_CLARIFICATION", reason: string | null, opts: { withoutReceipt?: boolean } = {}) {
  assertPerm(ctx, "edo.sign");
  const doc = await loadDoc(ctx, id);
  if (doc.status !== "NEW" && doc.status !== "NEEDS_CLARIFICATION") throw conflict("Документ уже обработан");
  if (action === "ACCEPTED" && !doc.receivedAt && !opts.withoutReceipt) throw badRequest("Сначала создайте приёмку или подтвердите подписание без приёмки");
  const adapter = adapterFor(doc.operator);
  const signer = { userId: ctx.user.id, name: ctx.user.name };
  let emulated = doc.operator === "EMULATOR";
  let note = reason;
  if (adapter) {
    try {
      const r = action === "ACCEPTED" ? await adapter.accept(doc.externalId, signer) : action === "REJECTED" ? await adapter.reject(doc.externalId, reason!, signer) : await adapter.requestClarification(doc.externalId, reason!, signer);
      emulated = r.emulated;
    } catch (e) {
      if (e instanceof EdoAdapterError) throw (e.code === "bad_state" ? conflict(e.message) : badRequest(e.message));
      throw badRequest(`Оператор не ответил: ${e instanceof Error ? e.message : String(e)}`);
    }
  } else {
    // Документ загружен файлом: ХЛЕБНО OS ничего не подписывает, это только отметка о решении, принятом в кабинете оператора.
    emulated = false;
    note = `${reason ? `${reason}. ` : ""}Решение принято вне ХЛЕБНО OS (отметка вручную).`.trim();
  }
  const upd = await db.edoDocument.updateMany({ where: { id, status: { in: ["NEW", "NEEDS_CLARIFICATION"] } }, data: { status: action, statusNote: note, decidedAt: new Date(), decidedById: ctx.user.id, emulated } });
  if (upd.count === 0) throw conflict("Документ уже обработан");
  const verb = action === "ACCEPTED" ? "подписан" : action === "REJECTED" ? "отклонён" : "возвращён на уточнение";
  await audit(ctx, `edo.${action === "ACCEPTED" ? "signed" : action === "REJECTED" ? "rejected" : "clarification"}`, "edoDocument", id, {
    summary: `УПД №${doc.number} (${doc.sellerName}) ${verb}${emulated ? " — ЭМУЛЯЦИЯ, КЭП не использовалась" : doc.operator === "FILE" ? " — отметка вручную" : ""}${reason ? `: ${reason}` : ""}`,
    before: { status: doc.status }, after: { status: action, emulated, withoutReceipt: !!opts.withoutReceipt && !doc.receivedAt },
  });
  return getEdoDocument(ctx, id);
}

export async function signEdoDocument(ctx: AuthCtx, id: string, input: z.infer<typeof edoSignSchema>) {
  const doc = await db.edoDocument.findUnique({ where: { id }, select: { operator: true } });
  if (doc?.operator === "EMULATOR" && !input.confirmEmulation) throw badRequest("Подтвердите, что это имитация подписи: КЭП не используется, юридической силы нет");
  return decide(ctx, id, "ACCEPTED", null, { withoutReceipt: input.withoutReceipt });
}
export const rejectEdoDocument = (ctx: AuthCtx, id: string, input: z.infer<typeof edoReasonSchema>) => decide(ctx, id, "REJECTED", input.reason);
export const clarifyEdoDocument = (ctx: AuthCtx, id: string, input: z.infer<typeof edoReasonSchema>) => decide(ctx, id, "NEEDS_CLARIFICATION", input.reason);

// ───────────────────────── Эмулятор: имитация входящего УПД ─────────────────────────

export async function emulatorIncoming(ctx: AuthCtx, input: z.infer<typeof edoIncomingSchema>) {
  assertPerm(ctx, "integrations.manage");
  if ((await currentOperatorId()) !== "EMULATOR") throw badRequest("Имитация доступна только при выбранном «Эмуляторе ЭДО»");
  const orders = await db.purchaseOrder.findMany({
    where: { legalEntityId: { in: ctx.legalEntityIds }, status: { in: [...OPEN_ORDER] }, ...(input.orderId ? { id: input.orderId } : {}) },
    include: { supplier: true, legalEntity: true, lines: { include: { item: true } } }, orderBy: { number: "desc" },
  });
  const order = orders.find((o) => o.supplier.inn && o.lines.length);
  if (!order) throw badRequest(input.orderId ? "Заявка не найдена или у поставщика не указан ИНН" : "Нет подтверждённых или отправленных заявок с поставщиком, у которого указан ИНН");
  const lines = order.lines.map((l) => ({ name: l.item.name, code: l.item.sku ?? undefined, unit: l.item.unit, qty: (l.qtyMilli - l.receivedMilli) / 1000, price: Number(l.priceKop) / 100, vatRate: "без НДС" as const }));
  if (input.discrepancy) {
    lines[0].qty = Math.max(0.001, Math.round(lines[0].qty * 0.9 * 1000) / 1000);
    if (lines[1]) lines[1].price = Math.round(lines[1].price * 1.08 * 100) / 100;
    lines.push({ name: "Дополнительная позиция (не по заявке)", code: undefined, unit: "шт", qty: 2, price: 150, vatRate: "без НДС" });
  }
  const externalId = `emu-${randomUUID()}`;
  const number = `ЭМУ-${String(Math.floor(1000 + Math.random() * 9000))}`;
  const xml = buildUpdXml({
    number, date: todayMsk(), fileId: `ON_NSCHFDOPPR_EMU_EMU-${order.supplier.inn}_${todayMsk().replaceAll("-", "")}_${externalId.slice(4, 12)}_0_0_0_0_0_00`,
    seller: { name: order.supplier.name, inn: order.supplier.inn, kpp: order.supplier.kpp }, buyer: { name: order.legalEntity.name, inn: order.legalEntity.inn, kpp: order.legalEntity.kpp }, lines,
  });
  await db.edoEmulatorDoc.create({ data: { externalId, xml } });
  await audit(ctx, "edo.emulator.incoming", "edo", externalId, { summary: `Эмулятор: имитирован входящий УПД №${number} от «${order.supplier.name}»${input.discrepancy ? " (с расхождениями)" : ""}` });
  return { externalId, number, supplier: order.supplier.name };
}
