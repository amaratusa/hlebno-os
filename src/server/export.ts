import path from "node:path";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { formatRub } from "@/lib/money";
import { formatDate, formatDateTime } from "@/lib/dates";

export type ColType = "text" | "money" | "date" | "number" | "percent";
export interface Column { key: string; header: string; type?: ColType; width?: number }
export type Row = Record<string, string | number | null | undefined>;
export interface TableDoc { title: string; subtitle?: string; columns: Column[]; rows: Row[]; totals?: Row; notes?: string[] }

const FONT_DIR = path.join(process.cwd(), "assets", "fonts");

/** Excel: суммы выгружаются числом в рублях с форматом «# ##0,00 ₽», чтобы с ними можно было считать. */
export async function toXlsx(doc: TableDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ХЛЕБНО OS";
  wb.created = new Date();
  const ws = wb.addWorksheet(doc.title.slice(0, 31).replace(/[\\/?*[\]:]/g, " "));
  ws.addRow([doc.title]).font = { bold: true, size: 14 };
  if (doc.subtitle) ws.addRow([doc.subtitle]).font = { color: { argb: "FF666666" } };
  ws.addRow([`Сформировано: ${formatDateTime(new Date())}`]).font = { color: { argb: "FF888888" }, size: 9 };
  ws.addRow([]);
  const header = ws.addRow(doc.columns.map((c) => c.header));
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFEBE3" } };
    cell.border = { bottom: { style: "thin", color: { argb: "FFBBB5A8" } } };
  });
  const addData = (r: Row, bold = false) => {
    const row = ws.addRow(
      doc.columns.map((c) => {
        const v = r[c.key];
        if (v === null || v === undefined || v === "") return null;
        if (c.type === "money") return Number(v) / 100;
        if (c.type === "date") return typeof v === "string" ? new Date(v + "T00:00:00Z") : v;
        if (c.type === "percent") return Number(v) / 100;
        return v;
      }),
    );
    doc.columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      if (c.type === "money") cell.numFmt = '#,##0.00 "₽"';
      if (c.type === "date") cell.numFmt = "dd.mm.yyyy";
      if (c.type === "percent") cell.numFmt = "0.0%";
    });
    if (bold) row.font = { bold: true };
  };
  doc.rows.forEach((r) => addData(r));
  if (doc.totals) addData(doc.totals, true);
  doc.columns.forEach((c, i) => (ws.getColumn(i + 1).width = c.width ?? (c.type === "money" ? 16 : c.type === "date" ? 12 : 24)));
  if (doc.notes?.length) {
    ws.addRow([]);
    doc.notes.forEach((n) => (ws.addRow([n]).font = { italic: true, color: { argb: "FF666666" } }));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function cellText(c: Column, v: Row[string]): string {
  if (v === null || v === undefined || v === "") return "";
  if (c.type === "money") return formatRub(Number(v));
  if (c.type === "date") return formatDate(String(v));
  if (c.type === "percent") return `${v}%`;
  return String(v);
}

/** PDF (A4, альбомная) со встроенным кириллическим шрифтом DejaVu Sans. */
export async function toPdf(doc: TableDoc): Promise<Buffer> {
  const pdf = new PDFDocument({ size: "A4", layout: "landscape", margin: 36, info: { Title: doc.title, Creator: "ХЛЕБНО OS" } });
  pdf.registerFont("regular", path.join(FONT_DIR, "DejaVuSans.ttf"));
  pdf.registerFont("bold", path.join(FONT_DIR, "DejaVuSans-Bold.ttf"));
  const chunks: Buffer[] = [];
  pdf.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => pdf.on("end", () => resolve(Buffer.concat(chunks))));

  const left = pdf.page.margins.left;
  const usable = pdf.page.width - left - pdf.page.margins.right;
  const weights = doc.columns.map((c) => c.width ?? (c.type === "money" ? 14 : c.type === "date" ? 10 : 22));
  const sumW = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / sumW) * usable);
  const bottom = pdf.page.height - pdf.page.margins.bottom - 20;

  pdf.font("bold").fontSize(15).fillColor("#2b2b2a").text(doc.title, left, 36);
  if (doc.subtitle) pdf.font("regular").fontSize(9.5).fillColor("#6f6a62").text(doc.subtitle);
  pdf.font("regular").fontSize(8).fillColor("#8c857b").text(`ХЛЕБНО OS · сформировано ${formatDateTime(new Date())}`);
  pdf.moveDown(0.8);

  const drawRow = (vals: string[], opts: { header?: boolean; bold?: boolean }) => {
    pdf.font(opts.header || opts.bold ? "bold" : "regular").fontSize(8);
    const heights = vals.map((v, i) => pdf.heightOfString(v || " ", { width: widths[i] - 8 }));
    const h = Math.max(...heights) + 8;
    if (pdf.y + h > bottom) {
      pdf.addPage();
      pdf.y = pdf.page.margins.top;
      if (!opts.header) drawRow(doc.columns.map((c) => c.header), { header: true });
    }
    const y = pdf.y;
    if (opts.header) pdf.rect(left, y, usable, h).fill("#efebe3");
    let x = left;
    vals.forEach((v, i) => {
      const c = doc.columns[i];
      const align = c.type === "money" || c.type === "number" || c.type === "percent" ? "right" : "left";
      pdf.fillColor("#2b2b2a").font(opts.header || opts.bold ? "bold" : "regular").fontSize(8).text(v, x + 4, y + 4, { width: widths[i] - 8, align });
      x += widths[i];
    });
    pdf.moveTo(left, y + h).lineTo(left + usable, y + h).lineWidth(0.4).strokeColor("#d9d3c7").stroke();
    pdf.y = y + h;
  };

  drawRow(doc.columns.map((c) => c.header), { header: true });
  if (doc.rows.length === 0) {
    pdf.font("regular").fontSize(9).fillColor("#8c857b").text("Нет данных за выбранный период", left, pdf.y + 8);
  }
  for (const r of doc.rows) drawRow(doc.columns.map((c) => cellText(c, r[c.key])), {});
  if (doc.totals) drawRow(doc.columns.map((c) => cellText(c, doc.totals![c.key])), { bold: true });
  if (doc.notes?.length) {
    pdf.moveDown(1);
    pdf.font("regular").fontSize(8).fillColor("#6f6a62");
    doc.notes.forEach((n) => pdf.text(n, left, pdf.y, { width: usable }));
  }
  pdf.end();
  return done;
}

export function fileResponse(buf: Buffer, fileName: string, format: "xlsx" | "pdf") {
  const type = format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf";
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="export.${format}"; filename*=UTF-8''${encodeURIComponent(fileName)}.${format}`,
      "Cache-Control": "no-store",
    },
  });
}
