import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AppError, unauthorized } from "@/server/errors";
import { gatewayContext } from "@/server/services/storefront-ingress";
import { db } from "@/server/db";
import { storefrontMailReady, sendStorefrontCode } from "@/server/services/storefront-mailer";
import { hitShared } from "@/server/rate-limit";
import { accountFor, COOKIE, normalizeContact, pilotSettings, profile, SESSION_TTL, startChallenge, tokenHash, verifyChallenge } from "@/server/services/storefront-account";
import { storefrontCatalog, placeStorefrontOrder } from "@/server/services/storefront-checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context={params:Promise<{action:string}>};
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
const json=(v:unknown,status=200)=>NextResponse.json(v,{status,headers});
const start=z.object({channel:z.literal("email"),contact:z.string().max(254),mode:z.literal("login"),consent:z.boolean().default(false)}).strict();
const verify=z.object({id:z.uuid(),code:z.string().regex(/^\d{6}$/)}).strict();
const order=z.object({key:z.uuid(),method:z.enum(["pickup","delivery"]),name:z.string().trim().min(1).max(120),phone:z.string().max(30),
  address:z.string().trim().max(500).optional(),saveName:z.boolean().default(false),items:z.array(z.object({id:z.string().min(1).max(40),qty:z.number().int().min(1).max(10),priceKop:z.number().int().min(1).max(10_000_000)}).strict()).min(1).max(20)}).strict();
async function body(req:NextRequest) {
  if(!req.headers.get("content-type")?.startsWith("application/json")|| Number(req.headers.get("content-length"))>8192) throw new AppError(400,"Некорректный запрос");
  const reader=req.body?.getReader();
  if(!reader)throw new AppError(400,"Нет данных");
  const chunks:Uint8Array[]=[];let size=0;
  try {
    for(;;){const c=await reader.read();if(c.done)break;size+=c.value.byteLength;if(size>8192){await reader.cancel();throw new AppError(413,"Запрос слишком велик");}chunks.push(c.value);}
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  }catch(e){if(e instanceof AppError)throw e;throw new AppError(400,"Некорректный запрос");}
}
async function guard(key:string,limit:number,windowMs:number) {
  if(await hitShared("storefront-buyer:"+key,{limit,windowMs},Date.now(),{requireShared:true})) throw new AppError(429,"Слишком много попыток. Повторите позже.");
}
const run = async (req:NextRequest,ctx:Context,post:boolean)=>{
  try{
    const incoming=gatewayContext(req.headers);
    if (!incoming) return json({error:"Не найдено"},404);
    const {action}=await ctx.params;
    const allowed=post?["start","verify","logout","order"]:["session","catalog","orders"];
    if(!allowed.includes(action)) return json({error:"Не найдено"},404);
    const config=pilotSettings();
    if(post && (req.headers.get("origin")!==config.origin || req.headers.get("sec-fetch-site")==="cross-site")) throw new AppError(403,"Запрос не с витрины");
    const existing=req.cookies.get(COOKIE)?.value;
    const account=await accountFor(existing);
    if(!post){
      if(action==="session")return json({account:account?profile(account):null,privacy:config.privacy,
        methods:{email:storefrontMailReady(),phone:false},
        captchaSiteKey:null});
      if(action==="catalog"&&account){const c=await storefrontCatalog();return json({outlet:c.outlet.name,delivery:c.delivery,products:c.products});}
      if(action==="orders"&&account){
        const rows=await db.order.findMany({where:{source:"SITE",customerId:account.customerId},orderBy:[{createdAt:"desc"},{id:"desc"}],take:30,select:{number:true,status:true,totalKop:true,isDelivery:true,createdAt:true}});
        return json({orders:rows.map(r=>({...r,totalKop:Number(r.totalKop)}))});
      }
      throw unauthorized();
    }
    const raw=await body(req);
    if(action==="start") {
      const d=start.parse(raw);const target=normalizeContact(d.channel,d.contact);
      if(account)throw new AppError(409,"Сначала выйдите из текущего аккаунта");
      if(!storefrontMailReady())throw new AppError(503,"Вход по email пока не подключён");
      await guard("email:ip:"+tokenHash(incoming.ip),12,900_000);
      await guard("email:contact:"+tokenHash(target),3,900_000);
      await guard("email:total",100,3600_000);
      return json(await startChallenge({channel:"email",contact:target,linkTo:null,consent:d.consent,send:(_kind,to,code)=>sendStorefrontCode(to,code)}));
    }
    if(action==="verify"){
      const d=verify.parse(raw);
      await guard("verify:ip:"+tokenHash(incoming.ip),24,600_000);
      await guard("verify:"+d.id,8,600_000);
      const res=await verifyChallenge(d.id,d.code,account);
      if(existing)await db.storefrontSession.deleteMany({where:{tokenHash:tokenHash(existing)}});
      const response=json({account:profile(res.account)});
      response.cookies.set(COOKIE,res.token,{httpOnly:true,path:"/",secure:true,sameSite:"lax",maxAge:SESSION_TTL});
      return response;
    }
    if(action==="logout"){
      if(existing)await db.storefrontSession.deleteMany({where:{tokenHash:tokenHash(existing)}});
      const response=json({ok:true});
      response.cookies.set(COOKIE,"",{httpOnly:true,path:"/",secure:true,sameSite:"lax",maxAge:0});
      return response;
    }
    if(action==="order"){
      if(!account)throw unauthorized();
      await guard("orders:"+account.id,10,600_000);
      return json(await placeStorefrontOrder(account,order.parse(raw)),201);
    }
    return json({error:"Не найдено"},404);
  }catch(e){
    if(e instanceof AppError)return json({error:e.message},e.status);
    if(e instanceof z.ZodError)return json({error:"Проверьте заполненные поля"},400);
    return json({error:"Временно недоступно. Попробуйте позже."},503);
  }
};
export const GET=(req:NextRequest,ctx:Context)=>run(req,ctx,false);
export const POST=(req:NextRequest,ctx:Context)=>run(req,ctx,true);
