import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { db } from "../db";
import { audit } from "../audit";
import { assertEntity, assertPerm, type AuthCtx } from "../auth/context";
import { badRequest } from "../errors";
import { mapRows, parseCsv, type Cell, type ParsedRow } from "@/lib/import-parse";
import { parseDateOnly } from "@/lib/dates";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export async function readTable(file: File): Promise<Cell[][]> {
  const name = file.name.toLowerCase();
  const buf = Buffer.from(await file.arrayBuffer());
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    let text = buf.toString("utf8");
    // Выписки часто в Windows-1251
    if (text.includes("\uFFFD")) text = new TextDecoder("windows-1251").decode(buf);
    return parseCsv(text);
  }
  if (name.endsWith(".xlsx")) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    const out: Cell[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = (row.values as unknown[]).slice(1).map((v) => {
        if (v && typeof v === "object" && !(v instanceof Date)) {
          const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[] };
          if (o.result !== undefined) return o.result as Cell;
          if (o.richText) return o.richText.map((r) => r.text).join("");
          if (o.text !== undefined) return String(o.text);
        }
        return v as Cell;
      });
      out.push(vals);
    });
    return out;
  }
  throw badRequest("Поддерживаются файлы .xlsx и .csv");
}

export function rowHash(r: Pick<ParsedRow, "date" | "kind" | "amountKop" | "description" | "counterparty">, occurrence = 0) {
  return createHash("sha256").update([r.date, r.kind, r.amountKop, r.description, r.counterparty ?? "", occurrence].join("|")).digest("hex").slice(0, 40);
}

/** Импорт выписки: mode=preview — только разбор и поиск дублей; mode=commit — запись операций. */
export async function importStatement(ctx: AuthCtx, accountId: string, file: File, mode: "preview" | "commit") {
  assertPerm(ctx, "finance.import");
  if (file.size > MAX_IMPORT_BYTES) throw badRequest("Файл больше 5 МБ");
  const account = await db.account.findUnique({ where: { id: accountId } });
  if (!account) throw badRequest("Счёт не найден");
  assertEntity(ctx, account.legalEntityId);
  const parsed = mapRows(await readTable(file));
  // Одинаковые строки в одном файле различаются порядковым номером вхождения.
  const seen = new Map<string, number>();
  const withHash = parsed.rows.map((r) => {
    const base = rowHash(r);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { ...r, hash: n === 0 ? base : rowHash(r, n) };
  });
  const existing = new Set(
    (await db.transaction.findMany({ where: { accountId, importHash: { in: withHash.map((r) => r.hash) } }, select: { importHash: true } })).map((t) => t.importHash),
  );
  const categories = await db.financeCategory.findMany({ where: { isArchived: false } });
  const catByName = new Map(categories.map((c) => [`${c.kind}|${c.name.toLowerCase()}`, c.id]));
  const rows = withHash.map((r) => ({
    ...r,
    duplicate: existing.has(r.hash),
    categoryId: r.categoryName ? catByName.get(`${r.kind}|${r.categoryName.toLowerCase()}`) ?? null : null,
  }));
  if (mode === "preview") return { mode, rows, errors: parsed.errors, total: rows.length, duplicates: rows.filter((r) => r.duplicate).length };

  const fresh = rows.filter((r) => !r.duplicate);
  const batch = await db.importBatch.create({
    data: { legalEntityId: account.legalEntityId, accountId, fileName: file.name.slice(0, 200), rowsTotal: rows.length, rowsImported: 0, rowsSkipped: 0, createdById: ctx.user.id },
  });
  const res = await db.transaction.createMany({
    data: fresh.map((r) => ({
      legalEntityId: account.legalEntityId, accountId, kind: r.kind, status: "COMPLETED" as const, amountKop: BigInt(r.amountKop),
      date: parseDateOnly(r.date), description: r.description, counterparty: r.counterparty, categoryId: r.categoryId,
      importBatchId: batch.id, importHash: r.hash, createdById: ctx.user.id, approvedById: ctx.user.id, approvedAt: new Date(),
    })),
    skipDuplicates: true,
  });
  await db.importBatch.update({ where: { id: batch.id }, data: { rowsImported: res.count, rowsSkipped: rows.length - res.count } });
  await audit(ctx, "finance.imported", "import_batch", batch.id, { summary: `Импорт «${file.name}»: ${res.count} из ${rows.length} строк`, after: { accountId, imported: res.count, skipped: rows.length - res.count, errors: parsed.errors.length } });
  return { mode, batchId: batch.id, imported: res.count, skipped: rows.length - res.count, errors: parsed.errors };
}
