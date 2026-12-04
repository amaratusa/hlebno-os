import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { backfillSkus } from "@/server/services/ops/sku-backfill";

const RUN = Date.now().toString(36);
let owner: Client;
const letters = "БВГДЖЗКЛМНПРСТФХЦЧШ";
const rnd = () => Array.from({ length: 3 }, () => letters[Math.floor(Math.random() * letters.length)]).join("");

beforeAll(async () => { owner = await ownerClient(); });

describe("артикулы товаров", () => {
  it("категория получает префикс, товар — ПРЕФИКС-0001; переименование и смена категории артикул не меняют", async () => {
    const prefix = `Я${rnd()}`;
    const cat = await owner.call("POST", "/product-categories", { name: `Хлеб ${RUN}`, skuPrefix: prefix.toLowerCase() });
    expect(cat.status).toBe(201);
    expect(cat.data.skuPrefix).toBe(prefix);
    const dup = await owner.call("POST", "/product-categories", { name: `Хлеб-2 ${RUN}`, skuPrefix: prefix });
    expect(dup.status).toBe(409);
    const auto = await owner.call("POST", "/product-categories", { name: `Выпечка ${RUN}` });
    expect(auto.data.skuPrefix).toMatch(/^[A-ZА-ЯЁ0-9]{2,4}$/);

    const a = await owner.call("POST", "/products", { name: `Ржаной ${RUN}`, categoryId: cat.data.id });
    const b = await owner.call("POST", "/products", { name: `Багет ${RUN}`, categoryId: cat.data.id, sku: "" });
    expect(a.data.sku).toBe(`${prefix}-0001`);
    expect(b.data.sku).toBe(`${prefix}-0002`);

    const renamed = await owner.call("PATCH", `/products/${a.data.id}`, { name: `Ржаной новый ${RUN}` });
    expect(renamed.data.sku).toBe(`${prefix}-0001`);
    const cleared = await owner.call("PATCH", `/products/${a.data.id}`, { sku: "" });
    expect(cleared.data.sku).toBe(`${prefix}-0001`);
    const moved = await owner.call("PATCH", `/products/${a.data.id}`, { categoryId: auto.data.id });
    expect(moved.data.sku).toBe(`${prefix}-0001`);

    // Явное переприсвоение: новый по текущей категории, прежний сохраняется.
    const re = await owner.call("POST", `/products/${a.data.id}/reassign-sku`);
    expect(re.status).toBe(200);
    expect(re.data.sku).toBe(`${auto.data.skuPrefix}-0001`);
    expect(re.data.prevSku).toBe(`${prefix}-0001`);
    expect((await owner.call("POST", `/products/${a.data.id}/reassign-sku`)).status).toBe(409);

    // Смена префикса категории не трогает выданные артикулы, новые товары идут с новым префиксом.
    const p2 = `Ю${rnd()}`;
    expect((await owner.call("PATCH", `/product-categories/${cat.data.id}`, { skuPrefix: p2 })).data.skuPrefix).toBe(p2);
    expect((await db.product.findUniqueOrThrow({ where: { id: b.data.id } })).sku).toBe(`${prefix}-0002`);
    expect((await owner.call("POST", "/products", { name: `Чиабатта ${RUN}`, categoryId: cat.data.id })).data.sku).toBe(`${p2}-0001`);
    // Пустой префикс при правке не стирает действующий.
    expect((await owner.call("PATCH", `/product-categories/${cat.data.id}`, { skuPrefix: "" })).data.skuPrefix).toBe(p2);
  });

  it("одновременное создание не выдаёт один номер дважды; ручной артикул пропускается", async () => {
    const prefix = `Э${rnd()}`;
    const cat = await owner.call("POST", "/product-categories", { name: `Кофе ${RUN}`, skuPrefix: prefix });
    const manual = await owner.call("POST", "/products", { name: `Ручной ${RUN}`, categoryId: cat.data.id, sku: `${prefix}-0003` });
    expect(manual.data.sku).toBe(`${prefix}-0003`);
    const rows = await Promise.all(Array.from({ length: 6 }, (_, i) => owner.call("POST", "/products", { name: `Латте ${i} ${RUN}`, categoryId: cat.data.id })));
    const skus = rows.map((r) => r.data.sku);
    expect(new Set(skus).size).toBe(6);
    expect(skus).not.toContain(`${prefix}-0003`);
    for (const s of skus) expect(s).toMatch(new RegExp(`^${prefix}-\\d{4}$`));
  });

  it("без категории — префикс ТОВ; ТОВ нельзя занять категорией", async () => {
    const p = await owner.call("POST", "/products", { name: `Без категории ${RUN}` });
    expect(p.data.sku).toMatch(/^ТОВ-\d{4}$/);
    expect((await owner.call("POST", "/product-categories", { name: `ТОВ ${RUN}`, skuPrefix: "ТОВ" })).status).toBe(409);
  });

  it("не допускает дубли PLU с разным числом ведущих нулей в карточке и импорте", async () => {
    const own = await owner.call("POST", "/products", { name: `PLU основной ${RUN}`, pluCode: "008842" });
    expect(own.status).toBe(201);
    expect((await owner.call("POST", "/products", { name: `PLU дубль ${RUN}`, pluCode: "8842" })).status).toBe(409);
    expect((await owner.call("PATCH", `/products/${own.data.id}`, { pluCode: "08842" })).status).toBe(200);
    const f = new FormData();
    f.set("file", new File([`Наименование;Код PLU;Цена\nPLU из файла ${RUN};8842;200\nНекорректный ${RUN};88A42;200\n`], "plu.csv", { type: "text/csv" }));
    f.set("commit", "true");
    const imported = await owner.call("POST", "/import/products", f);
    expect(imported.status).toBe(200);
    expect(imported.data.created).toBe(0);
    expect(imported.data.errors).toHaveLength(2);
  });

  it("предпросмотр и импорт не меняют товары при неоднозначном прежнем коде", async () => {
    const shared = `OLD-SHARED-${RUN}`;
    const commonName = `Одинаковое название ${RUN}`;
    const a = await db.product.create({ data: { name: commonName, sku: `NEW-A-${RUN}`, prevSku: shared, priceKop: BigInt(100) } });
    const b = await db.product.create({ data: { name: commonName, sku: `NEW-B-${RUN}`, prevSku: shared, priceKop: BigInt(200) } });
    await db.product.update({ where: { id: b.id }, data: { prevSku: a.sku } });
    const form = (commit: boolean, csv: string) => {
      const f = new FormData();
      f.set("file", new File([csv], "ambiguous.csv", { type: "text/csv" }));
      f.set("commit", String(commit));
      return f;
    };
    const seen = await owner.call("POST", "/import/products", form(false, `Наименование;Артикул;Цена\n${commonName};${a.sku};99\n${commonName};;99\n`));
    expect(seen.status).toBe(200);
    expect(seen.data.total).toBe(0);
    expect(seen.data.errors.map((e: { line: number }) => e.line)).toEqual([2, 3]);
    const conflict = await owner.call("POST", "/import/products", form(true, `Наименование;Артикул;Цена\n${commonName};${a.sku};99\n`));
    expect(conflict.data).toMatchObject({ updated: 0, created: 0 });
    await db.product.update({ where: { id: b.id }, data: { prevSku: shared } });
    const ambiguous = await owner.call("POST", "/import/products", form(true, `Наименование;Артикул;Цена\n${commonName};${shared};99\n`));
    expect(ambiguous.data).toMatchObject({ updated: 0, created: 0 });
    expect(ambiguous.data.errors[0].line).toBe(2);
    expect((await db.product.findUniqueOrThrow({ where: { id: a.id } })).priceKop).toBe(BigInt(100));
    expect((await db.product.findUniqueOrThrow({ where: { id: b.id } })).priceKop).toBe(BigInt(200));
  });

  it("перевод старых кодов: прежний код и PLU сохраняются, повторный запуск ничего не меняет", async () => {
    const cat = await db.productCategory.create({ data: { name: `Старые ${RUN}` } });
    const old = await db.product.create({ data: { name: `Пряники ${RUN}`, sku: String(10_000 + Math.floor(Math.random() * 89_999)), categoryId: cat.id, isWeighted: true } });
    const legacy = await db.product.create({ data: { name: `Эклер ${RUN}`, sku: `OLD-${RUN}`, categoryId: cat.id } });
    const demo = await db.product.create({ data: { name: `Демо ${RUN}`, sku: `DEMO-${RUN.slice(-3)}`, categoryId: cat.id } });
    const item = await db.stockItem.create({ data: { name: `Эклер ${RUN}`, sku: `OLD-${RUN}`, kind: "FINISHED", unit: "шт", productId: legacy.id } });
    await backfillSkus();
    const prefix = (await db.productCategory.findUniqueOrThrow({ where: { id: cat.id } })).skuPrefix!;
    const o = await db.product.findUniqueOrThrow({ where: { id: old.id } });
    const l = await db.product.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(o.sku).toMatch(new RegExp(`^${prefix}-\\d{4}$`));
    expect(o.prevSku).toBe(old.sku);
    expect(o.pluCode).toBe(old.sku);
    expect(l.prevSku).toBe(`OLD-${RUN}`);
    expect(l.pluCode).toBeNull();
    expect((await db.product.findUniqueOrThrow({ where: { id: demo.id } })).sku).toMatch(new RegExp(`^${prefix}-\\d{4}$`));
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: item.id } })).sku).toBe(l.sku);
    const again = await backfillSkus();
    expect(again.changed.find((c) => c.name.endsWith(RUN))).toBeUndefined();

    // Импорт файла со старым кодом находит товар и не откатывает артикул.
    const csv = `Наименование;Артикул;Код PLU;Цена\nЭклер ${RUN};OLD-${RUN};123;199\nНовинка ${RUN};;;150\n`;
    const f = new FormData();
    f.set("file", new File([csv], "p.csv", { type: "text/csv" }));
    f.set("commit", "true");
    const imp = await owner.call("POST", "/import/products", f);
    expect(imp.data).toMatchObject({ created: 1, updated: 1 });
    const l2 = await db.product.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(l2.sku).toBe(l.sku);
    expect(l2.pluCode).toBe("123");
    expect(l2.priceKop).toBe(BigInt(19_900));
    expect((await db.product.findFirstOrThrow({ where: { name: `Новинка ${RUN}` } })).sku).toMatch(/^ТОВ-\d{4}$/);
  });
});
