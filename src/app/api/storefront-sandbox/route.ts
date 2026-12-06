import { NextResponse } from "next/server";
import { z } from "zod";
import { assertPerm, ctxFromRequest } from "@/server/auth/context";
import { AppError } from "@/server/errors";
import { hitShared } from "@/server/rate-limit";
import { sandboxCatalogue, sandboxEnabled, sandboxSubmit } from "@/server/services/storefront-sandbox";

const opts = {headers: {"Cache-Control": "private, no-store"}};
const payload = z.object({key:z.uuid(), items:z.array(z.object({
  key:z.string().max(40), qty:z.number().int().min(1).max(10),
  unitPriceKop:z.number().int().nonnegative().max(1000000),
}).strict()).min(1).max(3)}).strict();

async function run(req: Request, submit: boolean) {
  if (!sandboxEnabled()) return NextResponse.json({error:"Не найдено"}, {...opts, status:404});
  try {
    const ctx = await ctxFromRequest(req);
    assertPerm(ctx, "orders.view");
    if (!submit) return NextResponse.json(await sandboxCatalogue(ctx), opts);
    assertPerm(ctx, "orders.edit");
    if (req.headers.get("origin") !== new URL(req.url).origin) return NextResponse.json({error:"Откройте форму на тестовом сайте"}, {...opts,status:403});
    if (await hitShared("storefront-sandbox:"+ctx.user.id, {limit:30, windowMs:60000}, Date.now(), {requireShared:true})) {
      return NextResponse.json({error:"Слишком много попыток; повторите через минуту"}, {...opts,status:429});
    }
    if (!req.headers.get("content-type")?.startsWith("application/json") || Number(req.headers.get("content-length"))>4096) {
      return NextResponse.json({error:"Некорректный запрос"}, {...opts,status:400});
    }
    const raw = await req.text();
    if (raw.length>4096) return NextResponse.json({error:"Запрос слишком велик"}, {...opts,status:413});
    let body:unknown;
    try { body=JSON.parse(raw); } catch { return NextResponse.json({error:"Некорректный запрос"}, {...opts,status:400}); }
    const parsed=payload.safeParse(body);
    if (!parsed.success) return NextResponse.json({error:"Проверьте позиции и количество"}, {...opts,status:400});
    return NextResponse.json(await sandboxSubmit(ctx, parsed.data.key, parsed.data.items), opts);
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({error:err.message}, {...opts,status:err.status});
    return NextResponse.json({error:"Не удалось записать тестовый заказ. Повторите с той же корзиной."}, {...opts,status:500});
  }
}
export const GET=(req:Request)=>run(req,false);
export const POST=(req:Request)=>run(req,true);
