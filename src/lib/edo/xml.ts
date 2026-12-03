/**
 * Минимальный разборщик XML без зависимостей: элементы, атрибуты, текст, CDATA, комментарии, сущности.
 * Нужен для УПД ФНС (простая структура без пространств имён). Не поддерживает DTD и внешние сущности — это намеренно.
 */
export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export class XmlError extends Error {}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

const NAME = "[^\\s/>=<\"']+";
const ATTR_RE = new RegExp(`(${NAME})\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "g");

export function parseXml(src: string): XmlNode {
  let s = src.replace(/^\uFEFF/, "");
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw new XmlError("DTD и внешние сущности не поддерживаются");
  s = s.replace(/<\?xml[^>]*\?>/i, "");
  const root: XmlNode = { name: "#root", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt < 0) {
      stack[stack.length - 1].text += decodeEntities(s.slice(i));
      break;
    }
    if (lt > i) stack[stack.length - 1].text += decodeEntities(s.slice(i, lt));
    if (s.startsWith("<!--", lt)) {
      const end = s.indexOf("-->", lt + 4);
      if (end < 0) throw new XmlError("Не закрыт комментарий");
      i = end + 3;
    } else if (s.startsWith("<![CDATA[", lt)) {
      const end = s.indexOf("]]>", lt + 9);
      if (end < 0) throw new XmlError("Не закрыт CDATA");
      stack[stack.length - 1].text += s.slice(lt + 9, end);
      i = end + 3;
    } else if (s.startsWith("<?", lt)) {
      const end = s.indexOf("?>", lt + 2);
      if (end < 0) throw new XmlError("Не закрыта инструкция");
      i = end + 2;
    } else if (s[lt + 1] === "/") {
      const end = s.indexOf(">", lt + 2);
      if (end < 0) throw new XmlError("Не закрыт тег");
      const name = s.slice(lt + 2, end).trim();
      const top = stack.pop();
      if (!top || stack.length === 0 || top.name !== name) throw new XmlError(`Ожидался закрывающий тег «${top?.name ?? "?"}», найден «${name}»`);
      i = end + 1;
    } else {
      // Открывающий тег: ищем «>» вне кавычек.
      let j = lt + 1;
      let quote = "";
      while (j < s.length) {
        const c = s[j];
        if (quote) { if (c === quote) quote = ""; } else if (c === '"' || c === "'") quote = c; else if (c === ">") break;
        j++;
      }
      if (j >= s.length) throw new XmlError("Не закрыт тег");
      let inner = s.slice(lt + 1, j);
      const selfClose = inner.endsWith("/");
      if (selfClose) inner = inner.slice(0, -1);
      const m = new RegExp(`^(${NAME})`).exec(inner.trim());
      if (!m) throw new XmlError("Пустое имя тега");
      const node: XmlNode = { name: m[1], attrs: {}, children: [], text: "" };
      const rest = inner.trim().slice(m[1].length);
      for (const a of rest.matchAll(ATTR_RE)) node.attrs[a[1]] = decodeEntities(a[2] ?? a[3] ?? "");
      stack[stack.length - 1].children.push(node);
      if (!selfClose) stack.push(node);
      i = j + 1;
    }
  }
  if (stack.length !== 1) throw new XmlError(`Не закрыт тег «${stack[stack.length - 1].name}»`);
  const el = root.children;
  if (el.length !== 1) throw new XmlError("В файле должен быть один корневой элемент");
  return el[0];
}

export const child = (n: XmlNode | undefined, name: string): XmlNode | undefined => n?.children.find((c) => c.name === name);
export const childrenOf = (n: XmlNode | undefined, name: string): XmlNode[] => n?.children.filter((c) => c.name === name) ?? [];
export const path = (n: XmlNode | undefined, ...names: string[]): XmlNode | undefined => names.reduce<XmlNode | undefined>((acc, nm) => child(acc, nm), n);

export function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Байты → текст с учётом кодировки из XML-декларации (УПД ФНС обычно в windows-1251). */
export function decodeXmlBytes(bytes: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  const enc = /<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(head)?.[1]?.toLowerCase() ?? "utf-8";
  const label = enc === "cp1251" ? "windows-1251" : enc;
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    throw new XmlError(`Кодировка «${enc}» не поддерживается`);
  }
}

/** Храним XML всегда как текст в UTF-8: декларацию кодировки приводим в соответствие. */
export function normalizeXmlDeclaration(xml: string): string {
  const body = xml.replace(/^\uFEFF/, "").replace(/<\?xml[^>]*\?>\s*/i, "");
  return `<?xml version="1.0" encoding="UTF-8"?>\n${body}`;
}
