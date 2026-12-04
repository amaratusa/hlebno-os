import { db } from "../../db";
import { audit } from "../../audit";
import { assertPerm, can, type AuthCtx } from "../../auth/context";
import { AppError, badRequest } from "../../errors";
import type { TableDoc } from "../../export";
import { MAX_IMPORT_BYTES, readTable } from "../import";
import { listSales } from "./sales";
import { stockOverview } from "./stock";
import { listProducts } from "./catalog";
import { assertUniquePlu, nextSku } from "./sku";
import { listPurchaseOrders } from "./purchasing";
import { listOrders } from "./commerce";
import { timesheet } from "./people";
import { amountCell, norm, type Cell } from "@/lib/import-parse";
import { addDays, todayMsk } from "@/lib/dates";

export type OpsExportKind = "sales" | "stock" | "products" | "purchases" | "orders" | "timesheet" | "documents";
export const OPS_EXPORTS: OpsExportKind[] = ["sales", "stock", "products", "purchases", "orders", "timesheet", "documents"];

const qty = (m: number | null | undefined) => (m === null || m === undefined ? null : m / 1000);

export async function buildOpsExport(ctx: AuthCtx, kind: OpsExportKind, q: URLSearchParams): Promise<{ doc: TableDoc; fileName: string }> {
  const today = todayMsk();
  const from = q.get("from") ?? addDays(today, -29);
  const to = q.get("to") ?? today;
  switch (kind) {
    case "sales": {
      const rows = await listSales(ctx, { from, to, outletId: q.get("outletId") ?? undefined });
      return {
        fileName: `Продажи ${from}_${to}`,
        doc: {
          title: "Продажи", subtitle: `${from} — ${to}`,
          columns: [
            { key: "soldAt", header: "Дата и время", width: 16 }, { key: "outlet", header: "Точка", width: 16 }, { key: "receiptNo", header: "Чек", width: 10 },
            { key: "payment", header: "Оплата", width: 10 }, { key: "isReturn", header: "Возврат", width: 8 }, { key: "discountKop", header: "Скидка", type: "money" }, { key: "totalKop", header: "Сумма", type: "money" },
          ],
          rows: rows.map((s) => ({ soldAt: new Date(s.soldAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }), outlet: s.outlet.name, receiptNo: s.receiptNo, payment: s.paymentMethod, isReturn: s.isReturn ? "да" : "", discountKop: s.discountKop, totalKop: s.isReturn ? -s.totalKop : s.totalKop })),
          totals: { soldAt: "Итого", totalKop: rows.reduce((a, s) => a + (s.isReturn ? -s.totalKop : s.totalKop), 0) },
        },
      };
    }
    case "stock": {
      const d = await stockOverview(ctx);
      return {
        fileName: `Остатки ${today}`,
        doc: {
          title: "Складские остатки", subtitle: `на ${today}`,
          columns: [{ key: "name", header: "Позиция", width: 26 }, { key: "unit", header: "Ед.", width: 6 }, { key: "onHand", header: "Остаток", type: "number" }, { key: "min", header: "Минимум", type: "number" }, { key: "costKop", header: "Цена", type: "money" }, { key: "valueKop", header: "Стоимость", type: "money" }],
          rows: d.items.map((i) => ({ name: i.name, unit: i.unit, onHand: qty(i.onHandMilli), min: qty(i.minQtyMilli), costKop: i.costKop, valueKop: i.valueKop })),
          totals: { name: "Итого", valueKop: d.items.reduce((a, i) => a + (i.valueKop ?? 0), 0) },
        },
      };
    }
    case "products": {
      const rows = await listProducts(ctx);
      return {
        fileName: `Ассортимент ${today}`,
        doc: {
          title: "Ассортимент",
          columns: [{ key: "name", header: "Наименование", width: 26 }, { key: "sku", header: "Артикул", width: 10 }, { key: "pluCode", header: "PLU", width: 8 }, { key: "barcode", header: "Штрихкод", width: 14 }, { key: "category", header: "Категория", width: 14 }, { key: "unit", header: "Ед.", width: 6 }, { key: "weightGrams", header: "Вес, г", type: "number" }, { key: "costKop", header: "Себестоимость", type: "money" }, { key: "priceKop", header: "Цена", type: "money" }, { key: "marginBp", header: "Маржа", type: "percent" }],
          rows: rows.map((p) => ({ name: p.name, sku: p.sku, pluCode: p.pluCode, barcode: p.barcode, category: p.category?.name ?? null, unit: p.unit, weightGrams: p.weightGrams, costKop: p.costKop, priceKop: p.priceKop, marginBp: p.marginBp === null ? null : p.marginBp / 100 })),
        },
      };
    }
    case "purchases": {
      const rows = await listPurchaseOrders(ctx);
      return {
        fileName: `Закупки ${today}`,
        doc: {
          title: "Заявки поставщикам",
          columns: [{ key: "number", header: "№", type: "number" }, { key: "date", header: "Дата", type: "date" }, { key: "supplier", header: "Поставщик", width: 22 }, { key: "warehouse", header: "Склад", width: 14 }, { key: "status", header: "Статус", width: 12 }, { key: "totalKop", header: "Сумма", type: "money" }],
          rows: rows.map((o) => ({ number: o.number, date: o.date, supplier: o.supplier.name, warehouse: o.warehouse.name, status: o.status, totalKop: o.totalKop })),
        },
      };
    }
    case "orders": {
      const rows = await listOrders(ctx);
      return {
        fileName: `Заказы ${today}`,
        doc: {
          title: "Заказы",
          columns: [{ key: "number", header: "№", type: "number" }, { key: "createdAt", header: "Создан", width: 12 }, { key: "source", header: "Источник", width: 10 }, { key: "status", header: "Статус", width: 12 }, { key: "customer", header: "Клиент", width: 18 }, { key: "totalKop", header: "Сумма", type: "money" }, { key: "paymentStatus", header: "Оплата", width: 10 }],
          rows: rows.map((o) => ({ number: o.number, createdAt: o.createdAt.slice(0, 10), source: o.source, status: o.status, customer: can(ctx, "customers.view") ? o.customer?.name ?? null : null, totalKop: o.totalKop, paymentStatus: o.paymentStatus })),
        },
      };
    }
    case "timesheet": {
      const rows = await timesheet(ctx, { from, to });
      return {
        fileName: `Табель ${from}_${to}`,
        doc: {
          title: "Табель", subtitle: `${from} — ${to}. Начисления — оценка по ставке, не расчёт зарплаты.`,
          columns: [{ key: "fullName", header: "Сотрудник", width: 24 }, { key: "position", header: "Должность", width: 14 }, { key: "done", header: "Смен", type: "number" }, { key: "hours", header: "Часов", type: "number" }, { key: "absent", header: "Неявок", type: "number" }, { key: "accrualKop", header: "Начислено (оценка)", type: "money" }],
          rows: rows.map((r) => ({ ...r, hours: Math.round((r.minutes / 60) * 10) / 10 })),
        },
      };
    }
    case "documents": {
      assertPerm(ctx, "documents.view");
      const rows = await db.document.findMany({ where: { OR: [{ legalEntityId: null }, { legalEntityId: { in: ctx.legalEntityIds } }] }, orderBy: { docDate: "desc" } });
      return {
        fileName: `Документы ${today}`,
        doc: {
          title: "Реестр документов",
          columns: [{ key: "title", header: "Документ", width: 26 }, { key: "type", header: "Тип", width: 10 }, { key: "number", header: "Номер", width: 10 }, { key: "docDate", header: "Дата", type: "date" }, { key: "validUntil", header: "Действует до", type: "date" }, { key: "counterparty", header: "Контрагент", width: 18 }, { key: "amountKop", header: "Сумма", type: "money" }, { key: "status", header: "Статус", width: 10 }],
          rows: rows.map((d) => ({ title: d.title, type: d.type, number: d.number, docDate: d.docDate?.toISOString().slice(0, 10), validUntil: d.validUntil?.toISOString().slice(0, 10), counterparty: d.counterparty, amountKop: d.amountKop === null ? null : Number(d.amountKop), status: d.status })),
        },
      };
    }
  }
}

// ── Импорт справочников из XLSX/CSV ──
const COLS: Record<string, string[]> = {
  name: ["наименование", "название", "товар", "позиция", "name"],
  plu: ["plu", "код plu", "код весов", "plu-код"],
  sku: ["артикул", "код", "sku"],
  barcode: ["штрихкод", "штрих-код", "barcode", "ean"],
  category: ["категория", "группа", "category"],
  price: ["цена", "розничная цена", "price"],
  cost: ["себестоимость", "закупочная цена", "cost"],
  weight: ["вес", "вес, г", "масса", "weight"],
  unit: ["ед", "ед.", "единица", "ед. изм.", "unit"],
  min: ["минимум", "мин. остаток", "минимальный остаток", "min"],
  kind: ["тип", "вид", "kind"],
};

function header(row: Cell[]) {
  const map: Record<string, number> = {};
  row.forEach((h, i) => {
    const n = norm(h);
    // Одна колонка — одно поле: «Код PLU» не должен заодно стать артикулом.
    for (const [k, syn] of Object.entries(COLS)) if (map[k] === undefined && syn.some((s) => n === s || n.startsWith(s + " ") || n.startsWith(s + ","))) { map[k] = i; break; }
  });
  return map;
}

/** Импорт товаров или номенклатуры склада: новые позиции создаются, существующие (по артикулу или названию) обновляются. */
export async function importCatalog(ctx: AuthCtx, kind: "products" | "stock-items", form: FormData) {
  assertPerm(ctx, kind === "products" ? "assortment.edit" : "warehouse.edit");
  const file = form.get("file");
  const commit = form.get("commit") === "true";
  if (!(file instanceof File)) throw badRequest("Прикрепите файл CSV или XLSX");
  if (file.size > MAX_IMPORT_BYTES) throw badRequest("Файл больше 5 МБ");
  const table = await readTable(file);
  let hi = -1, c: Record<string, number> = {};
  for (let i = 0; i < Math.min(10, table.length); i++) { const h = header(table[i]); if (h.name !== undefined) { hi = i; c = h; break; } }
  if (hi < 0) throw badRequest("Не найдена колонка «Наименование»");
  const errors: { line: number; message: string }[] = [];
  const rows: { line: number; name: string; sku: string | null; plu: string | null; barcode: string | null; category: string | null; priceKop: number | null; costKop: number | null; weight: number | null; unit: string | null; minMilli: number | null; kind: string | null }[] = [];
  for (let i = hi + 1; i < table.length; i++) {
    const r = table[i];
    const name = String(r?.[c.name] ?? "").trim();
    if (!name) continue;
    const s = (k: string) => (c[k] === undefined ? null : String(r[c[k]] ?? "").trim() || null);
    const price = c.price !== undefined ? amountCell(r[c.price]) : null;
    const cost = c.cost !== undefined ? amountCell(r[c.cost]) : null;
    const w = s("weight");
    const mn = s("min");
    const weight = w ? Number(w.replace(",", ".")) : null;
    const minV = mn ? Number(mn.replace(",", ".")) : null;
    if ((weight !== null && !Number.isFinite(weight)) || (minV !== null && !Number.isFinite(minV))) { errors.push({ line: i + 1, message: "Некорректное число" }); continue; }
    const plu = s("plu") || null;
    if (plu && !/^\d{1,6}$/.test(plu)) { errors.push({ line: i + 1, message: "PLU — до 6 цифр" }); continue; }
    rows.push({ line: i + 1, name: name.slice(0, 200), sku: s("sku"), plu, barcode: s("barcode")?.replace(/\D/g, "") || null, category: s("category"), priceKop: price, costKop: cost, weight, unit: s("unit"), minMilli: minV === null ? null : Math.round(minV * 1000), kind: s("kind") });
  }
  if (!commit && kind === "stock-items") return { total: rows.length, errors, preview: rows.slice(0, 30) };
  const accepted: typeof rows = [];
  let created = 0, updated = 0;
  for (const r of rows) {
    if (kind === "products") {
      // Тот же артикул мог быть прежним у одного товара и действующим у другого.
      // Два кандидата — ошибка строки, независимо от порядка их выдачи из базы.
      const byCode = r.sku ? await db.product.findMany({
        where: { OR: [{ sku: r.sku }, { prevSku: r.sku }] },
        take: 2,
      }) : [];
      if (byCode.length > 1) {
        errors.push({ line: r.line, message: "Артикул соответствует нескольким товарам. Укажите однозначный действующий артикул." });
        continue;
      }
      const byName = byCode.length === 0 ? await db.product.findMany({ where: { name: r.name }, take: 2 }) : [];
      if (byName.length > 1) {
        errors.push({ line: r.line, message: "Есть несколько товаров с таким названием. Укажите действующий артикул." });
        continue;
      }
      const existing = byCode[0] ?? byName[0] ?? null;
      if (r.plu) {
        try { await assertUniquePlu(r.plu, existing?.id); }
        catch (error) {
          if (!(error instanceof AppError) || error.status !== 409) throw error;
          errors.push({ line: r.line, message: error.message });
          continue;
        }
      }
      if (!commit) { accepted.push(r); continue; }
      const cat = r.category ? await db.productCategory.upsert({ where: { name: r.category }, create: { name: r.category }, update: {} }) : null;
      // Действующий артикул импорт не меняет; товару без артикула — код из файла или новый по категории.
      const sku = existing ? (existing.sku ? undefined : (existing.prevSku !== r.sku && r.sku) || (await nextSku(cat?.id ?? existing.categoryId))) : r.sku ?? (await nextSku(cat?.id));
      const data = {
        name: r.name, sku, pluCode: r.plu ?? undefined, barcode: r.barcode && /^\d{8,14}$/.test(r.barcode) ? r.barcode : null, categoryId: cat?.id ?? undefined,
        priceKop: r.priceKop === null ? undefined : BigInt(r.priceKop), manualCostKop: r.costKop === null ? undefined : BigInt(r.costKop),
        weightGrams: r.weight === null ? undefined : Math.round(r.weight), unit: r.unit && ["шт", "кг", "г", "л", "упак"].includes(r.unit) ? r.unit : undefined,
      };
      try {
        if (existing) {
          const changed = await db.product.updateMany({ where: { id: existing.id, updatedAt: existing.updatedAt }, data });
          if (!changed.count) { errors.push({ line: r.line, message: "Товар изменился во время импорта. Проверьте строку и повторите." }); continue; }
          updated++;
        } else {
          await db.product.create({ data });
          created++;
        }
      } catch (error) {
        if ((error as { code?: string }).code !== "P2002") throw error;
        errors.push({ line: r.line, message: "Артикул или PLU уже занят. Проверьте строку и повторите." });
      }
    } else {
      const existing = await db.stockItem.findFirst({ where: r.sku ? { OR: [{ sku: r.sku }, { name: r.name }] } : { name: r.name } });
      const k = norm(r.kind ?? "");
      const kindVal = /упак/.test(k) ? "PACKAGING" : /гот|продук/.test(k) ? "FINISHED" : /проч/.test(k) ? "OTHER" : undefined;
      const data = {
        name: r.name, sku: r.sku, unit: r.unit && ["кг", "л", "шт", "упак"].includes(r.unit) ? r.unit : undefined, kind: kindVal as never,
        costKop: (r.costKop ?? r.priceKop) === null ? undefined : BigInt((r.costKop ?? r.priceKop)!), minQtyMilli: r.minMilli ?? undefined,
      };
      if (existing) { await db.stockItem.update({ where: { id: existing.id }, data }); updated++; } else { await db.stockItem.create({ data }); created++; }
    }
  }
  if (!commit) return { total: accepted.length, errors, preview: accepted.slice(0, 30) };
  await audit(ctx, `${kind}.imported`, kind, null, { summary: `Импорт ${file.name}: создано ${created}, обновлено ${updated}` });
  return { total: rows.length, errors, created, updated };
}
