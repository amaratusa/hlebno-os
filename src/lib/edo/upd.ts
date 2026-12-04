/**
 * Разбор и сборка УПД (счёт-фактура и передаточный документ) в формате ФНС 5.03
 * (приказ ЕД-7-26/970@ с изменениями ЕД-7-26/1032@, файл ON_NSCHFDOPPR_…).
 *
 * Разбираются только реквизиты, нужные для приёмки: продавец, покупатель, номер и дата, строки (товар, единица, количество,
 * цена, НДС, суммы), итоги и коды маркировки (КИЗ / объёмно-сортовой учёт). Подписи и служебные блоки не проверяются:
 * это забота оператора ЭДО. Разбор проверялся на документах, собранных по описанию формата, а не на живых файлах оператора.
 */
import { child, childrenOf, decodeXmlBytes, escapeXml, normalizeXmlDeclaration, parseXml, XmlError, type XmlNode } from "./xml";

export class UpdParseError extends Error {}

export interface UpdParty { name: string; inn: string | null; kpp: string | null }
export interface UpdLine {
  lineNo: number;
  name: string;
  code: string | null;
  unit: string;
  qtyMilli: number;
  priceKop: number;
  netKop: number;
  vatRate: string;
  vatKop: number;
  totalKop: number;
  markingCodes: string[];
  markingQty: number | null;
  gtin: string | null;
}
export interface ParsedUpd {
  version: string | null;
  fileId: string | null;
  function: string | null;
  number: string;
  /** YYYY-MM-DD */
  date: string;
  currency: string;
  seller: UpdParty;
  buyer: UpdParty | null;
  lines: UpdLine[];
  totalNetKop: number;
  vatKop: number;
  totalKop: number;
  warnings: string[];
}

/** «1 234,56» / «100.00000» → копейки без плавающей точки (округление половина вверх). */
export function decimalToKop(s: string | undefined | null): number | null {
  if (s === undefined || s === null) return null;
  const t = s.trim().replace(/\s/g, "").replace(",", ".");
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(t);
  if (!m) return null;
  const frac = (m[3] ?? "").padEnd(3, "0");
  let kop = Number(m[2]) * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) kop += 1;
  return m[1] ? -kop : kop;
}

/** Количество → тысячные доли (как *Milli в базе). */
export function decimalToMilli(s: string | undefined | null): number | null {
  if (s === undefined || s === null) return null;
  const t = s.trim().replace(/\s/g, "").replace(",", ".");
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(t);
  if (!m) return null;
  const frac = (m[3] ?? "").padEnd(4, "0");
  let v = Number(m[2]) * 1000 + Number(frac.slice(0, 3));
  if (Number(frac[3]) >= 5) v += 1;
  return m[1] ? -v : v;
}

const OKEI: Record<string, string> = { "796": "шт", "166": "кг", "163": "г", "112": "л", "111": "мл", "778": "упак", "704": "набор", "625": "лист", "876": "усл. ед." };

function ddmmyyyyToIso(s: string | undefined): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec((s ?? "").trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  return Number.isNaN(new Date(`${iso}T00:00:00Z`).getTime()) ? null : iso;
}

function party(node: XmlNode | undefined): UpdParty | null {
  if (!node) return null;
  const id = child(node, "ИдСв");
  const ul = child(id, "СвЮЛУч");
  if (ul) return { name: ul.attrs["НаимОрг"] ?? "", inn: ul.attrs["ИННЮЛ"] || null, kpp: ul.attrs["КПП"] || null };
  const ip = child(id, "СвИП");
  if (ip) {
    const f = child(ip, "ФИО");
    const fio = [f?.attrs["Фамилия"], f?.attrs["Имя"], f?.attrs["Отчество"]].filter(Boolean).join(" ");
    return { name: `ИП ${fio}`.trim(), inn: ip.attrs["ИННФЛ"] || null, kpp: null };
  }
  const fl = child(id, "СвФЛУчастФХЖ");
  if (fl) {
    const fio = [fl.attrs["Фамилия"], fl.attrs["Имя"], fl.attrs["Отчество"]].filter(Boolean).join(" ");
    return { name: fio, inn: fl.attrs["ИННФЛ"] || null, kpp: null };
  }
  return null;
}

/** Сумма НДС: <СумНал><СумНал>…</СумНал></СумНал> (5.03) или <СумНал><СумНДС>…</СумНДС></СумНал> (прежние версии). */
function vatOf(node: XmlNode | undefined): number | null {
  if (!node) return null;
  const inner = child(node, "СумНал") ?? child(node, "СумНДС");
  const raw = inner ? inner.text.trim() : node.text.trim();
  return raw ? decimalToKop(raw) : null;
}

export function parseUpd(input: string | Uint8Array): ParsedUpd {
  let root: XmlNode;
  try {
    root = parseXml(typeof input === "string" ? input : decodeXmlBytes(input));
  } catch (e) {
    throw new UpdParseError(e instanceof XmlError ? `Файл не является корректным XML: ${e.message}` : "Файл не является корректным XML");
  }
  if (root.name !== "Файл") throw new UpdParseError("Это не УПД ФНС: корневой элемент должен быть «Файл»");
  const doc = child(root, "Документ");
  const sf = child(doc, "СвСчФакт");
  const table = child(doc, "ТаблСчФакт");
  if (!doc || !sf || !table) throw new UpdParseError("Не найдены блоки «Документ», «СвСчФакт» или «ТаблСчФакт»");
  const warnings: string[] = [];

  const version = root.attrs["ВерсФорм"] ?? null;
  if (version !== "5.03") warnings.push(`Версия формата ${version ?? "не указана"}, ожидалась 5.03: разобрано по общим правилам, проверьте суммы.`);

  const number = (sf.attrs["НомерДок"] ?? sf.attrs["НомерСчФ"] ?? "").trim();
  const date = ddmmyyyyToIso(sf.attrs["ДатаДок"] ?? sf.attrs["ДатаСчФ"]);
  if (!number) throw new UpdParseError("В документе нет номера (НомерДок)");
  if (!date) throw new UpdParseError("В документе нет корректной даты (ДатаДок, формат ДД.ММ.ГГГГ)");

  const seller = party(child(sf, "СвПрод"));
  if (!seller || !seller.name) throw new UpdParseError("В документе не указан продавец (СвПрод)");
  if (!seller.inn) warnings.push("У продавца не указан ИНН: поставщика по ИНН найти не получится.");
  const buyer = party(child(sf, "СвПокуп"));

  const lines: UpdLine[] = [];
  for (const [idx, t] of childrenOf(table, "СведТов").entries()) {
    const lineNo = Number(t.attrs["НомСтр"]) || idx + 1;
    const name = (t.attrs["НаимТов"] ?? "").trim();
    if (!name) throw new UpdParseError(`Строка ${lineNo}: нет наименования товара (НаимТов)`);
    const qtyMilli = decimalToMilli(t.attrs["КолТов"]);
    const net = decimalToKop(t.attrs["СтТовБезНДС"]);
    const gross = decimalToKop(t.attrs["СтТовУчНал"]);
    if (qtyMilli === null || qtyMilli <= 0) throw new UpdParseError(`Строка ${lineNo}: не указано количество (КолТов)`);
    if (gross === null && net === null) throw new UpdParseError(`Строка ${lineNo}: не указана стоимость`);
    const vatNode = child(t, "СумНал");
    const vatRate = (t.attrs["НалСт"] ?? "без НДС").trim();
    const vat = vatOf(vatNode) ?? (net !== null && gross !== null ? gross - net : 0);
    const netKop = net ?? (gross! - vat);
    const totalKop = gross ?? netKop + vat;
    let priceKop = decimalToKop(t.attrs["ЦенаТов"]);
    if (priceKop === null) priceKop = Math.round((netKop * 1000) / qtyMilli);
    const ext = child(t, "ДопСведТов");
    const ids = child(ext, "НомСредИдентТов");
    const kizes = childrenOf(ids, "КИЗ").map((k) => k.text.trim()).filter(Boolean);
    const pack = childrenOf(ids, "НомУпак").map((k) => k.text.trim()).filter(Boolean);
    const unit = (t.attrs["НаимЕдИзм"] ?? OKEI[t.attrs["ОКЕИ_Тов"] ?? ""] ?? "шт").trim() || "шт";
    const line: UpdLine = {
      lineNo, name, code: (ext?.attrs["КодТов"] ?? ext?.attrs["АртикулТов"] ?? null) || null, unit, qtyMilli, priceKop, netKop, vatRate, vatKop: vat, totalKop,
      markingCodes: kizes.length ? kizes : pack, markingQty: ids?.attrs["КолВедМарк"] ? Number(ids.attrs["КолВедМарк"]) || null : null, gtin: ext?.attrs["ГТИН"] ?? null,
    };
    // Проверка согласованности строки: НДС и суммы должны сходиться (допуск на округление цены).
    if (Math.abs(line.netKop + line.vatKop - line.totalKop) > 1) warnings.push(`Строка ${lineNo}: без НДС + НДС ≠ с НДС.`);
    const byPrice = Math.round((qtyMilli * priceKop) / 1000);
    if (Math.abs(byPrice - netKop) > Math.max(2, Math.round(qtyMilli / 1000))) warnings.push(`Строка ${lineNo}: количество × цена ≠ стоимость без НДС.`);
    lines.push(line);
  }
  if (!lines.length) throw new UpdParseError("В документе нет товарных строк (СведТов)");

  const sumNet = lines.reduce((a, l) => a + l.netKop, 0);
  const sumVat = lines.reduce((a, l) => a + l.vatKop, 0);
  const sumTotal = lines.reduce((a, l) => a + l.totalKop, 0);
  const all = child(table, "ВсегоОпл");
  const totalNet = decimalToKop(all?.attrs["СтТовБезНДСВсего"]);
  const totalGross = decimalToKop(all?.attrs["СтТовУчНалВсего"]);
  const totalVat = vatOf(child(all, "СумНалВсего"));
  const totals = { totalNetKop: totalNet ?? sumNet, vatKop: totalVat ?? sumVat, totalKop: totalGross ?? sumTotal };
  if (Math.abs(totals.totalKop - sumTotal) > 1) warnings.push(`Итог документа (${(totals.totalKop / 100).toFixed(2)}) не равен сумме строк (${(sumTotal / 100).toFixed(2)}).`);
  if (Math.abs(totals.vatKop - sumVat) > 1) warnings.push(`НДС в итогах (${(totals.vatKop / 100).toFixed(2)}) не равен сумме НДС по строкам (${(sumVat / 100).toFixed(2)}).`);

  return {
    version, fileId: root.attrs["ИдФайл"] ?? null, function: doc.attrs["Функция"] ?? null, number, date,
    currency: sf.attrs["КодОКВ"] ?? child(sf, "ДопСвФХЖ1")?.attrs["КодОКВ"] ?? "643", seller, buyer, lines, ...totals, warnings,
  };
}

// ───────────────────────── Сборка (для эмулятора оператора и тестов) ─────────────────────────

export interface UpdBuildLine { name: string; code?: string; unit: string; qty: number; price: number; vatRate: "без НДС" | "0%" | "10%" | "20%" | "22%"; markingCodes?: string[]; gtin?: string }
export interface UpdBuildSpec {
  number: string;
  /** YYYY-MM-DD */
  date: string;
  seller: UpdParty & { address?: string };
  buyer: UpdParty;
  lines: UpdBuildLine[];
  /** Для проверки расхождений: подменить итог документа (рубли). */
  totalOverride?: number;
  fileId?: string;
}

const money = (kop: number) => (kop / 100).toFixed(2);
const qtyStr = (milli: number) => (milli / 1000).toString();
const OKEI_BY_UNIT: Record<string, string> = { "шт": "796", "кг": "166", "г": "163", "л": "112", "мл": "111", "упак": "778" };

/** Собирает УПД 5.03 (СЧФДОП) с корректными суммами. Идентификаторы оператора в ИдФайл условные. */
export function buildUpdXml(spec: UpdBuildSpec): string {
  const [y, m, d] = spec.date.split("-");
  const rows = spec.lines.map((l, i) => {
    const qtyMilli = Math.round(l.qty * 1000);
    const priceKop = Math.round(l.price * 100);
    const net = Math.round((qtyMilli * priceKop) / 1000);
    const rate = l.vatRate === "без НДС" ? null : Number(l.vatRate.replace("%", ""));
    const vat = rate === null ? 0 : Math.round((net * rate) / 100);
    const kizes = (l.markingCodes ?? []).map((k) => `<КИЗ>${escapeXml(k)}</КИЗ>`).join("");
    const ext = l.code || l.gtin || kizes
      ? `<ДопСведТов${l.code ? ` КодТов="${escapeXml(l.code)}"` : ""}${l.gtin ? ` ГТИН="${escapeXml(l.gtin)}"` : ""}>${kizes ? `<НомСредИдентТов>${kizes}</НомСредИдентТов>` : ""}</ДопСведТов>` : "";
    return { net, vat, gross: net + vat, xml: `<СведТов НомСтр="${i + 1}" НаимТов="${escapeXml(l.name)}" ОКЕИ_Тов="${OKEI_BY_UNIT[l.unit] ?? "796"}" НаимЕдИзм="${escapeXml(l.unit)}" КолТов="${qtyStr(qtyMilli)}" ЦенаТов="${money(priceKop)}" СтТовБезНДС="${money(net)}" НалСт="${l.vatRate}" СтТовУчНал="${money(net + vat)}">${ext}<Акциз><БезАкциз>без акциза</БезАкциз></Акциз><СумНал>${rate === null ? "<БезНДС>без НДС</БезНДС>" : `<СумНал>${money(vat)}</СумНал>`}</СумНал></СведТов>` };
  });
  const net = rows.reduce((a, r) => a + r.net, 0);
  const vat = rows.reduce((a, r) => a + r.vat, 0);
  const gross = spec.totalOverride !== undefined ? Math.round(spec.totalOverride * 100) : rows.reduce((a, r) => a + r.gross, 0);
  const party = (p: UpdParty & { address?: string }) => `<ИдСв><СвЮЛУч НаимОрг="${escapeXml(p.name)}" ИННЮЛ="${escapeXml(p.inn ?? "")}"${p.kpp ? ` КПП="${escapeXml(p.kpp)}"` : ""}/></ИдСв>`;
  const marked = spec.lines.some((l) => l.markingCodes?.length) ? 1 : 0;
  const fileId = spec.fileId ?? `ON_NSCHFDOPPR_EMU_EMU-${spec.seller.inn ?? "0"}_${y}${m}${d}_${spec.number.replace(/\W/g, "")}_0_${marked}_0_0_0_00`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Файл ИдФайл="${escapeXml(fileId)}" ВерсФорм="5.03" ВерсПрог="Эмулятор ЭДО ХЛЕБНО OS">
<Документ КНД="1115131" Функция="СЧФДОП" ДатаИнфПр="${d}.${m}.${y}" ВремИнфПр="10.00.00" НаимЭконСубСост="${escapeXml(spec.seller.name)}">
<СвСчФакт НомерДок="${escapeXml(spec.number)}" ДатаДок="${d}.${m}.${y}">
<СвПрод>${party(spec.seller)}</СвПрод>
<СвПокуп>${party(spec.buyer)}</СвПокуп>
<ДопСвФХЖ1 КодОКВ="643"/>
</СвСчФакт>
<ТаблСчФакт>
${rows.map((r) => r.xml).join("\n")}
<ВсегоОпл СтТовБезНДСВсего="${money(net)}" СтТовУчНалВсего="${money(gross)}"><СумНалВсего><СумНал>${money(vat)}</СумНал></СумНалВсего></ВсегоОпл>
</ТаблСчФакт>
</Документ>
</Файл>`;
  return normalizeXmlDeclaration(xml);
}

