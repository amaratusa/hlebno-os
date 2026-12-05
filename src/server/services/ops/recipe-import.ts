import { createHash, timingSafeEqual } from "node:crypto";
import { recipeSchema } from "@/lib/schemas-ops";
import { db } from "../../db";
import { audit } from "../../audit";
import { assertPerm, type AuthCtx } from "../../auth/context";
import { hashToken } from "../../auth/crypto";
import { badRequest, conflict, forbidden } from "../../errors";
import { isDemoGuest } from "../../demo";
import { CARD_HEADERS, ITEM_HEADERS, normalized, readRecipeWorkbook, RECIPE_IMPORT_BYTES, type ImportIssue, type ImportRow } from "./recipe-xlsx";
import { draftRecipeData } from "./recipes";

type Input = ReturnType<typeof recipeSchema.parse>;
type Ingredient = Input["ingredients"][number];
type CatalogEntry = { id: string; name: string; sku: string | null };
type StockEntry = CatalogEntry & { unit: string };
type CatalogDb = Pick<typeof db, "product" | "stockItem" | "recipe">;
type Card = {row: number; code: string; familyId: string; input: Input; productName?: string};

const text = (row: ImportRow, idx: number) => {
  const v = row.values[idx];
  return v == null ? undefined : String(v).trim() || undefined;
};
function number(row: ImportRow, i: number, label: string) {
  const s = text(row, i);
  if (!s) return undefined;
  if (!/^-?\d+(?:[.,]\d+)?$/.test(s)) throw new Error("Поле «" + label + "»: нужно число.");
  const v = Number(s.replace(",", "."));
  if (!Number.isFinite(v) || Math.abs(v) > 2_000_000_000) throw new Error("Поле «" + label + "»: число вне диапазона.");
  return v;
}
function scaled(v: number | undefined, scale: number, label: string) {
  if (v === undefined) return;
  const n = Math.round(v * scale);
  if (Math.abs(n / scale - v) > 1e-10) throw new Error("Поле «" + label + "»: слишком много знаков после запятой для единицы в ОС.");
  return n;
}

const units: Record<string, [kind: string, factor: number]> = {
  "г": ["weight", 1], "кг": ["weight", 1000], "мл": ["volume", 1], "л": ["volume", 1000], "шт": ["piece", 1], "упак": ["pack", 1],
};
export function stockQtyMilli(qty: number, input: string, stock: string) {
  const key = (unit: string) => normalized(unit).replace(/\.$/, "");
  const a = units[key(input)], b = units[key(stock)];
  if (!input || (key(input) !== key(stock) && (!a || !b || a[0] !== b[0]))) throw new Error("Несовместимые единицы: «" + input + "» в Excel, «" + stock + "» в ОС.");
  const v = a && b ? qty * a[1] / b[1] : qty;
  const n = scaled(v, 1000, ITEM_HEADERS[2]);
  if (!n || n < 1 || n > 2_000_000_000) throw new Error("Количество на партию должно быть больше нуля и в пределах единицы склада.");
  return n;
}
const itemRoles = new Map<string, Ingredient["role"]>([["мука","FLOUR"],["вода","WATER"],["закваска","STARTER"],["прочее","OTHER"]]);
const familyFor = (code: string) => "xlsx-recipe:" + createHash("sha256").update(normalized(code)).digest("hex");

function identifiers(rows: ImportRow[], skuCol: number, nameCol: number) {
  const skus = [...new Set(rows.map(r=>text(r, skuCol)).filter((v): v is string => !!v && v.length <= 200))];
  const names = [...new Set(rows.map(r=>text(r, nameCol)).filter((v): v is string => !!v && v.length <= 200))];
  return {skus,names};
}
function choose<T extends CatalogEntry>(index: Map<string,T[]>, sku?: string, name?: string) {
  if (sku) {
    const matches = index.get("s:"+sku.toLowerCase()) ?? [];
    if (matches.length !== 1) throw new Error(matches.length ? "Артикул «"+sku+"» соответствует нескольким позициям." : "Артикул «"+sku+"» не найден.");
    if (name && normalized(matches[0].name) !== normalized(name)) throw new Error("Название «"+name+"» не совпадает с артикулом «"+sku+"».");
    return matches[0];
  }
  const matches = index.get("n:"+(name??"").toLowerCase()) ?? [];
  if (matches.length !== 1) throw new Error(matches.length ? "У «"+name+"» несколько совпадений. Укажите артикул." : "Позиция «"+name+"» не найдена в справочнике ОС.");
  return matches[0];
}
function add<T extends CatalogEntry>(index: Map<string,T[]>, entry: T) {
  for (const key of ["n:"+entry.name.toLowerCase(), ...(entry.sku ? ["s:"+entry.sku.toLowerCase()] : [])]) {
    const bucket = index.get(key) ?? [];
    bucket.push(entry);
    index.set(key,bucket);
  }
}
const nameOrCode = ({names,skus}: ReturnType<typeof identifiers>) => [
  { sku: { in: skus, mode: "insensitive" as const } },
  { name: { in: names, mode: "insensitive" as const } },
];
const boundedMessage = (e: unknown) => e instanceof Error ? e.message.slice(0, 420) : "Проверьте данные строки.";

async function plan(client: CatalogDb, parsed: Awaited<ReturnType<typeof readRecipeWorkbook>>) {
  const issues: ImportIssue[] = [...parsed.issues];
  const {cards,items} = parsed;
  const [stock, products, existing] = await Promise.all([
    client.stockItem.findMany({
      where: {isArchived:false, kind:{in:["RAW","PACKAGING","OTHER"]}, OR:nameOrCode(identifiers(items,4,1))},
      select: {id:true,name:true,sku:true,unit:true}, take:10001,
    }),
    client.product.findMany({where:{isActive:true, OR:nameOrCode(identifiers(cards,4,5))},select:{id:true,name:true,sku:true},take:1001}),
    client.recipe.findMany({where:{OR:[
      {familyId:{in:cards.map(r=>text(r,0)).filter((v): v is string=>!!v).map(familyFor)}},
      {name:{in:cards.map(r=>text(r,1)).filter((v): v is string=>!!v && v.length<=200),mode:"insensitive"}},
    ]},select:{familyId:true,name:true},take:1001}),
  ]);
  if(stock.length>10000 || products.length>1000 || existing.length>1000) throw badRequest("Слишком много совпадений в справочниках. Уточните артикулы и сократите файл.");
  const stockIndex = new Map<string,StockEntry[]>();
  stock.forEach(s=>add(stockIndex,s));
  const productIndex = new Map<string,CatalogEntry[]>();
  products.forEach(p=>add(productIndex,p));
  const existingCode = new Set(existing.map(x=>x.familyId));
  const existingNames = new Set(existing.map(x=>normalized(x.name)));
  const declared = new Map<string, ImportRow>();
  const names = new Set<string>();
  for(const row of cards) {
    const code = text(row,0);
    if (!code || !/^[\p{L}\p{N}._-]{1,64}$/u.test(code)) {issues.push({sheet:"Техкарты",row:row.row,message:"Укажите код до 64 символов: буквы, цифры, точка, дефис или подчёркивание."}); continue;}
    const key=normalized(code);
    if (declared.has(key)) {issues.push({sheet:"Техкарты",row:row.row,message:"Код «"+code+"» повторяется в файле."});continue;}
    declared.set(key,row);
  }
  const lines = new Map<string,Ingredient[]>();
  const encountered = new Set<string>();
  for(const row of items) {
    try {
      const code=normalized(text(row,0)??"");
      if(!code || !declared.has(code)) throw new Error("Код ингредиента не совпадает ни с одной техкартой из файла.");
      encountered.add(code);
      const sku=text(row,4), name=text(row,1);
      if (!sku && !name) throw new Error("Укажите название сырья или артикул.");
      if ((sku?.length??0)>200 || (name?.length??0)>200) throw new Error("Название сырья или артикул длиннее 200 символов.");
      const item=choose(stockIndex,sku,name);
      const qty=number(row,2,ITEM_HEADERS[2]);
      if(qty === undefined) throw new Error("Укажите количество сырья на всю партию.");
      const rawRole=text(row,5);
      const role=rawRole ? itemRoles.get(normalized(rawRole)) : "OTHER";
      if(!role) throw new Error("Выберите роль: Мука, Вода, Закваска или Прочее.");
      const comment=text(row,6);
      if (comment && comment.length>200) throw new Error("Комментарий длиннее 200 символов.");
      const bucket=lines.get(code)??[];
      if(bucket.length>=100) throw new Error("Максимум 100 строк состава на техкарту.");
      bucket.push({itemId:item.id,qtyMilli:stockQtyMilli(qty,text(row,3)??"",item.unit),role,comment:comment??null});
      lines.set(code,bucket);
    }catch(e){ issues.push({sheet:"Ингредиенты",row:row.row,message:boundedMessage(e)}); }
  }
  const ready: Card[] = [];
  for(const [key,row] of declared) {
    try {
      const code=text(row,0)!;
      const familyId=familyFor(code);
      const name=text(row,1);
      if(!name || name.length>200) throw new Error("Укажите название техкарты длиной до 200 символов.");
      const nameKey=normalized(name);
      if (names.has(nameKey)) throw new Error("Название техкарты повторяется в файле.");
      names.add(nameKey);
      if(existingCode.has(familyId) || existingNames.has(nameKey)) throw new Error("Такая техкарта уже есть. Импорт не перезаписывает существующие карты.");
      if(!encountered.has(key)) throw new Error("Добавьте состав на листе «Ингредиенты».");
      const ingredients=lines.get(key)??[];
      if(!ingredients.length) throw new Error("Нет корректных строк состава.");
      const sku=text(row,4), productName=text(row,5);
      if ((sku?.length??0)>200 || (productName?.length??0)>200) throw new Error("Название или артикул товара длиннее 200 символов.");
      const product=sku || productName ? choose(productIndex,sku,productName) : undefined;
      const n=(i: number)=>number(row,i,CARD_HEADERS[i]);
      const m=(i: number)=>scaled(n(i),100,CARD_HEADERS[i]);
      const input=recipeSchema.safeParse({
        name, productId:product?.id, status:"DRAFT", yieldQty:n(2),unitWeightGrams:n(3),starterType:text(row,6),
        doughTempC:n(7),fermentation:text(row,8),proofing:text(row,9),bakeTempC:n(10),bakeMinutes:n(11),
        steps:text(row,12),lossBp:m(13),packagingCostKop:m(14),directCostKop:m(15),targetMarginBp:m(16),notes:text(row,17),ingredients,
      });
      if(!input.success) {
        const i=input.error.issues[0];
        const fields: Record<string,number>={yieldQty:2,unitWeightGrams:3,starterType:6,doughTempC:7,fermentation:8,proofing:9,bakeTempC:10,bakeMinutes:11,steps:12,lossBp:13,packagingCostKop:14,directCostKop:15,targetMarginBp:16,notes:17};
        throw new Error("Проверьте поле «"+(CARD_HEADERS[fields[String(i.path[0])]]??"состав")+"». Значение отсутствует или вне допустимого диапазона.");
      }
      ready.push({row:row.row,code,familyId,input:input.data,productName:product?.name});
    } catch(e){ issues.push({sheet:"Техкарты",row:row.row,message:boundedMessage(e)}); }
  }
  return {ready,issues};
}
function token(ctx:AuthCtx, fileHash:string, ready: Card[]) {
  return hashToken(JSON.stringify(["recipe-xlsx-v1",ctx.user.id,ctx.sessionId,fileHash,ready]));
}
export async function importRecipes(ctx:AuthCtx, req:Request) {
  assertPerm(ctx,"recipes.view");
  assertPerm(ctx,"recipes.edit");
  if(isDemoGuest(ctx.user.email)) throw forbidden("Гостевой вход не поддерживает импорт техкарт.");
  let form:FormData;
  try {form=await req.formData();}catch {throw badRequest("Выберите файл Excel .xlsx.");}
  const file=form.get("file");
  const mode=form.get("mode");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".xlsx") || file.size>RECIPE_IMPORT_BYTES || file.size===0) throw badRequest("Выберите файл Excel .xlsx до 2 МБ.");
  if(mode!=="preview" && mode!=="commit") throw badRequest("Сначала откройте предпросмотр.");
  const supplied=form.get("previewToken");
  if(mode==="commit" && (typeof supplied!=="string" || !/^[0-9a-f]{64}$/.test(supplied))) throw badRequest("Сначала откройте предпросмотр.");
  const bytes=Buffer.from(await file.arrayBuffer());
  const parsed=await readRecipeWorkbook(bytes);
  const fileHash=createHash("sha256").update(bytes).digest("hex");
  if(mode==="preview") {
    const result=await plan(db,parsed);
    return {
      mode,total:parsed.cards.length, errorCount:result.issues.length, errors:result.issues.slice(0,100),
      cards:result.ready.map(c=>({code:c.code,name:c.input.name,yieldQty:c.input.yieldQty,ingredientCount:c.input.ingredients.length,product:c.productName??null})),
      previewToken:result.ready.length && !result.issues.length ? token(ctx,fileHash,result.ready) : null,
    };
  }
  return db.$transaction(async tx=>{
    const result=await plan(tx,parsed);
    if(!result.ready.length || result.issues.length ||
      !timingSafeEqual(Buffer.from(supplied as string,"hex"),Buffer.from(token(ctx,fileHash,result.ready),"hex"))) {
      throw conflict("Файл или данные ОС изменились после предпросмотра. Проверьте файл снова. Черновики не созданы.");
    }
    const created: {id:string; name:string}[] = [];
    for(const card of result.ready){
      const saved=await tx.recipe.create({data:draftRecipeData(ctx,card.input,card.familyId),select:{id:true,name:true}});
      created.push(saved);
    }
    await audit(ctx,"recipes.imported","recipe",null,{summary:"Excel: создано "+created.length+" черновиков",after:{recipes:created.map(c=>c.id)}},tx);
    return {mode,created};
  },{isolationLevel:"Serializable",timeout:15000});
}

