import { describe, expect, it } from "vitest";
import { buildUpdXml, decimalToKop, decimalToMilli, parseUpd, UpdParseError } from "@/lib/edo/upd";
import { decodeXmlBytes, parseXml } from "@/lib/edo/xml";
import { compareDocument, lineKeys, normalizeName, suggestItems, toItemUnits, unitFactor } from "@/lib/edo/match";

const seller = { name: "ООО «Мельница «Северная»», тест & Ко", inn: "7801234567", kpp: "780101001" };
const buyer = { name: "ООО «Хлебно»", inn: "7812345678", kpp: "781201001" };

describe("XML", () => {
  it("разбирает атрибуты, текст, сущности, CDATA и комментарии", () => {
    const n = parseXml(`<?xml version="1.0"?><a x="1&amp;2" y='q'><!-- c --><b>t &lt; u</b><c><![CDATA[<raw>]]></c><d/></a>`);
    expect(n.attrs).toEqual({ x: "1&2", y: "q" });
    expect(n.children.map((c) => c.name)).toEqual(["b", "c", "d"]);
    expect(n.children[0].text).toBe("t < u");
    expect(n.children[1].text).toBe("<raw>");
  });
  it("отвергает DTD, незакрытые и перепутанные теги", () => {
    expect(() => parseXml(`<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>`)).toThrow();
    expect(() => parseXml("<a><b></a>")).toThrow();
    expect(() => parseXml("<a>")).toThrow();
    expect(() => parseXml("not xml")).toThrow();
  });
  it("читает windows-1251 по декларации", () => {
    const text = '<?xml version="1.0" encoding="windows-1251"?><Файл ИдФайл="Хлеб"/>';
    const bytes = Uint8Array.from(Array.from(text, (ch) => { const c = ch.charCodeAt(0); return c >= 0x410 && c <= 0x44f ? c - 0x410 + 0xc0 : c; }));
    expect(parseXml(decodeXmlBytes(bytes)).attrs["ИдФайл"]).toBe("Хлеб");
  });
});

describe("числа без плавающей точки", () => {
  it("деньги и количество", () => {
    expect(decimalToKop("100.00000")).toBe(10000);
    expect(decimalToKop("1 234,565")).toBe(123457);
    expect(decimalToKop("0.005")).toBe(1);
    expect(decimalToKop("-12.30")).toBe(-1230);
    expect(decimalToKop("abc")).toBeNull();
    expect(decimalToMilli("2.5")).toBe(2500);
    expect(decimalToMilli("0.0005")).toBe(1);
    expect(decimalToMilli("10")).toBe(10000);
  });
});

describe("УПД 5.03", () => {
  const xml = buildUpdXml({
    number: "125/А", date: "2026-12-01", seller, buyer,
    lines: [
      { name: "Мука пшеничная в/с", code: "МК-01", unit: "кг", qty: 100, price: 52.5, vatRate: "без НДС" },
      { name: "Масло сливочное 82%", unit: "кг", qty: 12.5, price: 640, vatRate: "22%" },
      { name: "Молоко пастеризованное", unit: "л", qty: 2, price: 90, vatRate: "10%", gtin: "04601234567893", markingCodes: ["0104601234567893215AbC", "0104601234567893216XyZ"] },
    ],
  });

  it("собирает и разбирает документ без потерь", () => {
    const p = parseUpd(xml);
    expect(p.version).toBe("5.03");
    expect(p.number).toBe("125/А");
    expect(p.date).toBe("2026-12-01");
    expect(p.seller).toEqual(seller);
    expect(p.buyer).toEqual(buyer);
    expect(p.lines).toHaveLength(3);
    expect(p.lines[0]).toMatchObject({ lineNo: 1, name: "Мука пшеничная в/с", code: "МК-01", unit: "кг", qtyMilli: 100_000, priceKop: 5250, netKop: 525000, vatRate: "без НДС", vatKop: 0, totalKop: 525000 });
    expect(p.lines[1]).toMatchObject({ qtyMilli: 12_500, priceKop: 64000, netKop: 800000, vatRate: "22%", vatKop: 176000, totalKop: 976000 });
    expect(p.lines[2].markingCodes).toEqual(["0104601234567893215AbC", "0104601234567893216XyZ"]);
    expect(p.lines[2].gtin).toBe("04601234567893");
    expect(p.totalNetKop).toBe(525000 + 800000 + 18000);
    expect(p.vatKop).toBe(176000 + 1800);
    expect(p.totalKop).toBe(p.totalNetKop + p.vatKop);
    expect(p.warnings).toEqual([]);
  });

  it("предупреждает, когда итог не сходится со строками", () => {
    const p = parseUpd(buildUpdXml({ number: "1", date: "2026-12-01", seller, buyer, totalOverride: 9999, lines: [{ name: "Соль", unit: "кг", qty: 1, price: 10, vatRate: "без НДС" }] }));
    expect(p.warnings.some((w) => w.includes("Итог документа"))).toBe(true);
  });

  it("принимает ИП-продавца, старую запись НДС и числовой ОКЕИ", () => {
    const x = `<?xml version="1.0" encoding="UTF-8"?><Файл ИдФайл="x" ВерсФорм="5.02"><Документ КНД="1115131" Функция="СЧФДОП"><СвСчФакт НомерДок="7" ДатаДок="03.12.2026">
      <СвПрод><ИдСв><СвИП ИННФЛ="780100000001"><ФИО Фамилия="Иванов" Имя="Иван" Отчество="Иванович"/></СвИП></ИдСв></СвПрод></СвСчФакт>
      <ТаблСчФакт><СведТов НомСтр="1" НаимТов="Яйцо С1" ОКЕИ_Тов="796" КолТов="30" ЦенаТов="10" СтТовБезНДС="300.00" НалСт="20%" СтТовУчНал="360.00"><СумНал><СумНДС>60.00</СумНДС></СумНал></СведТов></ТаблСчФакт></Документ></Файл>`;
    const p = parseUpd(x);
    expect(p.seller).toEqual({ name: "ИП Иванов Иван Иванович", inn: "780100000001", kpp: null });
    expect(p.lines[0]).toMatchObject({ unit: "шт", vatKop: 6000, totalKop: 36000 });
    expect(p.warnings.some((w) => w.includes("5.02"))).toBe(true);
  });

  it("понятно отказывает на чужих и неполных файлах", () => {
    expect(() => parseUpd("<a/>")).toThrow(UpdParseError);
    expect(() => parseUpd("не xml")).toThrow(/XML/);
    expect(() => parseUpd(`<Файл ВерсФорм="5.03"><Документ><СвСчФакт НомерДок="1" ДатаДок="32.13.2026"/><ТаблСчФакт/></Документ></Файл>`)).toThrow(/дат/);
    expect(() => parseUpd(`<Файл><Документ><СвСчФакт НомерДок="1" ДатаДок="01.12.2026"><СвПрод><ИдСв><СвЮЛУч НаимОрг="X" ИННЮЛ="1"/></ИдСв></СвПрод></СвСчФакт><ТаблСчФакт/></Документ></Файл>`)).toThrow(/товарных строк/);
  });
});

describe("сопоставление и расхождения", () => {
  it("ключи и нормализация", () => {
    expect(normalizeName("Мука «Пшеничная», В/С (25 кг)")).toBe("мука пшеничная в с 25 кг");
    expect(lineKeys("МК-01", "Мука")).toEqual(["code:мк-01", "name:мука"]);
    expect(lineKeys(null, "Ёлка")).toEqual(["name:елка"]);
  });
  it("единицы: кг↔г, л↔мл, несовместимые", () => {
    expect(unitFactor("г", "кг")).toBe(0.001);
    expect(unitFactor("кг", "г")).toBe(1000);
    expect(unitFactor("шт", "кг")).toBeNull();
    expect(unitFactor("кор", "кор")).toBe(1);
    expect(toItemUnits({ qtyMilli: 5_000_000, priceKop: 10, unit: "г" }, "кг")).toEqual({ qtyMilli: 5000, priceKop: 10000 });
  });
  it("подсказки по названию", () => {
    const items = [{ id: "1", name: "Мука пшеничная высший сорт", unit: "кг" }, { id: "2", name: "Масло сливочное", unit: "кг" }, { id: "3", name: "Дрожжи", unit: "кг" }];
    expect(suggestItems("Мука пшеничная в/с 25 кг", items)[0].id).toBe("1");
    expect(suggestItems("Сахар", items)).toEqual([]);
  });
  it("расхождения с заявкой: количество, цена, лишнее, недопоставка, несопоставленное", () => {
    const d = compareDocument(
      [
        { lineNo: 1, name: "Мука", unit: "кг", qtyMilli: 90_000, priceKop: 5200, stockItemId: "f", itemUnit: "кг" },
        { lineNo: 2, name: "Масло", unit: "кг", qtyMilli: 10_000, priceKop: 70000, stockItemId: "b", itemUnit: "кг" },
        { lineNo: 3, name: "Подарок", unit: "шт", qtyMilli: 2_000, priceKop: 100, stockItemId: "g", itemUnit: "шт" },
        { lineNo: 4, name: "Нечто", unit: "шт", qtyMilli: 1_000, priceKop: 100, stockItemId: null, itemUnit: null },
      ],
      [
        { itemId: "f", itemName: "Мука", qtyMilli: 100_000, receivedMilli: 0, priceKop: 5200 },
        { itemId: "b", itemName: "Масло", qtyMilli: 10_000, receivedMilli: 0, priceKop: 64000 },
        { itemId: "y", itemName: "Дрожжи", qtyMilli: 5_000, receivedMilli: 0, priceKop: 20000 },
      ],
    );
    const kinds = d.map((x) => x.kind).sort();
    expect(kinds).toEqual(["extra", "missing", "price", "qty", "unmapped"]);
    expect(d.find((x) => x.kind === "unmapped")?.blocking).toBe(true);
    expect(d.filter((x) => x.blocking)).toHaveLength(1);
  });
  it("без заявки расхождений по количеству и цене нет", () => {
    expect(compareDocument([{ lineNo: 1, name: "Мука", unit: "кг", qtyMilli: 1000, priceKop: 100, stockItemId: "f", itemUnit: "кг" }], null)).toEqual([]);
  });
});
