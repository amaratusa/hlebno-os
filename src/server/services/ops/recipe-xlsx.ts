import ExcelJS from "exceljs";
import JSZip from "jszip";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { badRequest } from "../../errors";

export const RECIPE_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_INFLATED = 8 * 1024 * 1024;
export const CARD_HEADERS = ["Код техкарты", "Название техкарты", "Выход партии, шт.", "Вес 1 шт., г", "Артикул товара", "Название товара", "Тип закваски", "Темп. теста, °C", "Брожение", "Расстойка", "Печь, °C", "Выпечка, мин", "Технология", "Потери, %", "Упаковка, ₽", "Прямые затраты, ₽", "Целевая маржа, %", "Примечания"];
export const ITEM_HEADERS = ["Код техкарты", "Сырьё как в ОС", "Количество на партию", "Ед. изм.", "Артикул сырья", "Роль", "Комментарий"];
export type RecipeImportSheet = "Техкарты" | "Ингредиенты";
export interface ImportIssue { sheet: RecipeImportSheet; row: number; message: string }
type Value = string | number | null;
export interface ImportRow { row: number; values: Value[] }
export const normalized = (s: string) => s.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru");
const member = /^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:app|core|custom)\.xml|xl\/(?:workbook\.xml|styles\.xml|sharedStrings\.xml|calcChain\.xml|metadata\.xml|_rels\/workbook\.xml\.rels|theme\/theme\d{1,2}\.xml|worksheets\/sheet\d{1,2}\.xml|printerSettings\/printerSettings\d{1,2}\.bin|worksheets\/_rels\/sheet\d{1,2}\.xml\.rels))$/;

async function boundedWorkbook(bytes: Buffer) {
  if (bytes.length < 4 || bytes.length > RECIPE_IMPORT_BYTES || bytes.readUInt32LE(0) !== 0x04034b50) throw badRequest("Выберите файл Excel .xlsx до 2 МБ");
  try {
    const source = await JSZip.loadAsync(bytes);
    const files = Object.values(source.files).filter((f) => !f.dir);
    if (!files.length || files.length > 45 || !source.file("xl/workbook.xml")) throw new Error();
    const clean = new JSZip();
    let inflated = 0;
    for (const file of files) {
      if (!member.test(file.name) || (file.unsafeOriginalName && file.unsafeOriginalName !== file.name)) throw new Error();
      // ExcelJS receives a fresh zip assembled only from verified, bounded streams.
      const stream = file.nodeStream("nodebuffer");
      const pieces: Buffer[] = [];
      await pipeline(stream, new Writable({
        write(piece: Buffer, _encoding, done) {
          inflated += piece.length;
          if (inflated > MAX_INFLATED) return done(new Error("Workbook size limit"));
          pieces.push(piece);
          done();
        },
      }));
      const data = Buffer.concat(pieces);
      if (!file.name.endsWith(".bin")) {
        const xml = new TextDecoder("utf-8", { fatal: true }).decode(data);
        if (/<!DOCTYPE|<!ENTITY|TargetMode\s*=\s*["']External["']/i.test(xml)) throw new Error();
        if (file.name.startsWith("xl/worksheets/sheet") && /<(?:\w+:)?(?:row|c)\s[^>]*\br=["'](?:[A-Z]{3,}|[A-Z]*[0-9]{5,})/i.test(xml)) throw new Error();
        // ExcelJS expects the default SpreadsheetML namespace; the distributed
        // template uses the equivalent x: prefix. Leave escaped cell text intact.
        const sheetNs = /xmlns:x=(["'])http:\/\/schemas\.openxmlformats\.org\/spreadsheetml\/2006\/main\1/;
        clean.file(file.name, sheetNs.test(xml)
          ? xml.replace(sheetNs, 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"').replace(/(<\/?)x:([A-Za-z][\w.-]*)(?=[\s/>])/g, "$1$2")
          : xml);
      } else clean.file(file.name, data);
    }
    const output = await clean.generateAsync({type: "nodebuffer", compression: "STORE"});
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(output as unknown as ArrayBuffer);
    return wb;
  } catch {
    throw badRequest("Не удалось открыть .xlsx. Используйте шаблон без вложенных файлов, внешних ссылок и лишних вкладок.");
  }
}

function scalar(cell: ExcelJS.Cell): Value {
  const v = cell.value;
  if (v == null || typeof v === "number" || typeof v === "string") return v ?? null;
  if (typeof v === "object" && "richText" in v) return v.richText.map(x => x.text).join("");
  throw new Error();
}

function rows(wb: ExcelJS.Workbook, sheet: RecipeImportSheet, headers: string[], maximum: number, issues: ImportIssue[]) {
  const ws = wb.getWorksheet(sheet);
  if (!ws) throw badRequest("Нет листа «" + sheet + "». Сохраните его название из шаблона.");
  if (ws.rowCount > 9000 || ws.columnCount > 40) throw badRequest("Слишком большой лист «" + sheet + "».");
  let header = 0;
  let columns: number[] = [];
  for (let i = 1; i <= Math.min(ws.rowCount, 20); i++) {
    const cells = new Map<string, number>();
    let duplicate = false;
    ws.getRow(i).eachCell((c, n) => {
      const text = normalized(c.text);
      if (!text) return;
      if (cells.has(text)) duplicate = true;
      cells.set(text, n);
    });
    const resolved = headers.map(h => cells.get(normalized(h)));
    if (!duplicate && resolved.every((i): i is number => i !== undefined)) {
      header = i; columns = resolved; break;
    }
  }
  if (!header) throw badRequest("На листе «" + sheet + "» не найдены все заголовки шаблона. Не переименовывайте колонки.");
  const result: ImportRow[] = [];
  let nonEmpty = 0;
  ws.eachRow((r, row) => {
    if (row <= header) return;
    try {
      const values = columns.map(c => scalar(r.getCell(c)));
      if (values.every(v => v == null || (typeof v === "string" && !v.trim()))) return;
      nonEmpty++;
      if (nonEmpty <= maximum) result.push({row, values});
    } catch {
      nonEmpty++;
      if (nonEmpty <= maximum) issues.push({sheet, row, message: "Используйте обычный текст или число без формул и ссылок."});
    }
  });
  if (nonEmpty > maximum) throw badRequest("На листе «" + sheet + "» можно заполнить не больше " + maximum + " строк за один импорт.");
  return result;
}

export async function readRecipeWorkbook(bytes: Buffer) {
  const wb = await boundedWorkbook(bytes);
  const issues: ImportIssue[] = [];
  const cards = rows(wb, "Техкарты", CARD_HEADERS, 100, issues);
  const items = rows(wb, "Ингредиенты", ITEM_HEADERS, 3000, issues);
  if (!cards.length && !issues.length) issues.push({sheet: "Техкарты", row: 0, message: "Добавьте хотя бы одну техкарту."});
  return { cards, items, issues };
}

