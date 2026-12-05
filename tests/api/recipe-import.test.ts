import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { client, ownerClient, userClient } from "../support/api";
import { db } from "@/server/db";
import { CARD_HEADERS, ITEM_HEADERS } from "@/server/services/ops/recipe-xlsx";
import { stockQtyMilli } from "@/server/services/ops/recipe-import";

async function file(opts:{formula?:boolean;unknown?:boolean;extra?:string;code?:string}= {}) {
  const wb=new ExcelJS.Workbook();
  const a=wb.addWorksheet("Техкарты"), b=wb.addWorksheet("Ингредиенты");
  const code=opts.code??"TK-EXCEL";
  a.getRow(7).values=[null,...CARD_HEADERS];
  b.getRow(7).values=[null,...ITEM_HEADERS];
  a.getRow(8).values=[null,code,"Тестовый хлеб "+code,10,85,"PROD-REC","Импортный хлеб","Ржаная",24,"2 часа","1 час",220,35,"Замесить и выпечь",5,10,20,50,"Тест"];
  b.getRow(8).values=[null,code,"Импортная мука",opts.formula ? {formula:"250+250",result:500}:500,"г",opts.unknown?"NOT-FOUND":"RAW-REC","Мука"];
  b.getRow(9).values=[null,code,"Импортная вода",300,"мл",null,"Вода"];
  if(opts.extra) {
    a.getRow(9).values=[null,opts.extra,"Ещё карта",5];
    b.getRow(10).values=[null,opts.extra,"Неизвестный компонент",10,"г"];
  }
  const bytes=await wb.xlsx.writeBuffer();
  return new File([new Uint8Array(bytes)],"Техкарты.xlsx");
}
function form(f:File,mode="preview",token?:string) {
  const body=new FormData();
  body.set("file",f);body.set("mode",mode);
  if(token)body.set("previewToken",token);
  return body;
}

describe("Импорт техкарт из Excel",()=>{
  it("разбирает исходный шаблон, если указан путь к нему",async ()=>{
    const path=process.env.RECIPE_TEMPLATE_TEST_FILE;
    if(!path) return;
    const owner=await ownerClient();
    const uploaded=new File([new Uint8Array(await readFile(path))],"Шаблон.xlsx");
    const r=await owner.call("POST","/recipes/import",form(uploaded));
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.errors).toEqual([{sheet:"Техкарты",row:0,message:"Добавьте хотя бы одну техкарту."}]);
  });
  it("даёт предпросмотр без записи и один раз создаёт черновик с проверенным составом",async()=>{
    const owner=await ownerClient();
    await db.stockItem.createMany({data:[
      {name:"Импортная мука",sku:"RAW-REC",unit:"кг",costKop:8400},
      {name:"Импортная вода",unit:"л",costKop:200},
    ]});
    await db.product.create({data:{name:"Импортный хлеб",sku:"PROD-REC"}});
    const existing=await db.recipe.create({data:{familyId:"manual-active",name:"Рабочая карта",yieldQty:2,status:"ACTIVE"}});
    const uploaded=await file();
    const unauthorized=await client().call("POST","/recipes/import",form(uploaded));
    expect(unauthorized.status).toBe(401);
    const seller=await userClient("SELLER");
    expect((await seller.c.call("POST","/recipes/import",form(uploaded))).status).toBe(403);
    expect((await owner.call("POST","/recipes/import",form(uploaded,"commit"))).status).toBe(400);
    for (const opts of [{formula:true},{unknown:true},{extra:"TK-BROKEN"}]) {
      const r=await owner.call("POST","/recipes/import",form(await file(opts)));
      expect(r.status, JSON.stringify(r.data)).toBe(200);
      expect(r.data.errorCount).toBeGreaterThan(0);
      expect(r.data.previewToken).toBeNull();
    }
    const r=await owner.call("POST","/recipes/import",form(uploaded));
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.errors).toEqual([]);
    expect(r.data.cards).toEqual([{code:"TK-EXCEL",name:"Тестовый хлеб TK-EXCEL",yieldQty:10,ingredientCount:2,product:"Импортный хлеб"}]);
    expect(await db.recipe.count({where:{name:"Тестовый хлеб TK-EXCEL"}})).toBe(0);
    const other=await ownerClient();
    expect((await other.call("POST","/recipes/import",form(uploaded,"commit",r.data.previewToken))).status).toBe(409);
    expect((await owner.call("POST","/recipes/import",form(await file({code:"TK-CHANGED"}),"commit",r.data.previewToken))).status).toBe(409);
    const saved=await owner.call("POST","/recipes/import",form(uploaded,"commit",r.data.previewToken));
    expect(saved.status).toBe(200);
    expect(saved.data.created).toHaveLength(1);
    const id=saved.data.created[0].id;
    const detail=await owner.call("GET","/recipes/"+id);
    expect(detail.status).toBe(200);
    const {recipe}=detail.data;
    expect(recipe.status).toBe("DRAFT");
    expect(recipe.lossBp).toBe(500);
    expect(recipe.packagingCostKop).toBe(1000);
    expect(recipe.ingredients.map((i:{qtyMilli:number})=>i.qtyMilli)).toEqual([500,300]);
    expect(await db.auditLog.count({where:{action:"recipes.imported"}})).toBeGreaterThan(0);
    expect((await owner.call("POST","/recipes/import",form(uploaded,"commit",r.data.previewToken))).status).toBe(409);
    expect((await owner.call("POST","/recipes/import",form(uploaded))).data.previewToken).toBeNull();
    expect((await db.recipe.findUnique({where:{id:existing.id}}))?.status).toBe("ACTIVE");
  });
  it("проверяет единицы и не округляет невыразимый остаток до другого значения",()=>{
    expect(()=>stockQtyMilli(3.5,"г","кг")).toThrow();
    expect(stockQtyMilli(350,"мл","л")).toBe(350);
    expect(stockQtyMilli(2,"шт","шт")).toBe(2000);
    expect(()=>stockQtyMilli(3,"г","л")).toThrow(/Несовместимые/);
  });
});

