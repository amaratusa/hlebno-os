import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AppError, unauthorized } from "@/server/errors";
import { clientIp } from "@/server/auth/context";
import { db } from "@/server/db";
import { smtpConfigured, sendMail } from "@/server/mailer";
import { hitShared } from "@/server/rate-limit";
import { accountFor, COOKIE, normalizeContact, pilotSettings, profile, SESSION_TTL, startChallenge, tokenHash, verifyChallenge } from "@/server/services/storefront-account";
import { storefrontCatalog, placeStorefrontOrder } from "@/server/services/storefront-checkout";

type Context={params:Promise<{action:string}>};
const headers={"Cache-Control":"private, no-store"};
const json=(v:unknown,status=200)=>NextResponse.json(v,{status,headers});
const start=z.object({channel:z.enum(["email","phone"]),contact:z.string().max(254),mode:z.enum(["login","link"]),consent:z.boolean().default(false),captcha:z.string().max(2048).optional()}).strict();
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
async function verifyCaptcha(value:string|undefined, expectedHostname:string) {
  const secret=process.env.STOREFRONT_TURNSTILE_SECRET;
  if (!secret || !value) throw new AppError(400,"Подтвердите проверку перед отправкой SMS");
  const result=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{method:"POST",body:new URLSearchParams({secret,response:value}),signal:AbortSignal.timeout(8000),redirect:"error"});
  const payload=await result.json();
  if (!result.ok || payload.success!==true || payload.hostname!==expectedHostname || payload.action!=="buyer_sms") throw new AppError(400,"Проверка не пройдена. Повторите её.");
}
async function sendCode(channel:"email"|"phone",to:string,code:string) {
  const content="ХЛЕБНО: код входа "+code+". Действует 10 минут.";
  if(channel==="email"){await sendMail(to,"Код входа ХЛЕБНО",content);return;}
  const number=to.slice(1);
  const r=await fetch("https://sms.ru/sms/send",{method:"POST",body:new URLSearchParams({api_id:process.env.STOREFRONT_SMS_RU_KEY!,to:number,msg:content,json:"1"}),signal:AbortSignal.timeout(8000),redirect:"error"});
  const v=await r.json();
  if(!r.ok||v?.sms?.[number]?.status!=="OK")throw new Error("SMS provider did not accept message");
}
const run = async (req:NextRequest,ctx:Context,post:boolean)=>{
  try{
    const config=pilotSettings();
    const {action}=await ctx.params;
    const existing=req.cookies.get(COOKIE)?.value;
    const account=await accountFor(existing);
    if(!post){
      if(action==="session")return json({account:account?profile(account):null,privacy:config.privacy,
        methods:{email:smtpConfigured(),phone:!!(process.env.STOREFRONT_SMS_RU_KEY&&process.env.STOREFRONT_TURNSTILE_SECRET&&process.env.STOREFRONT_TURNSTILE_SITE_KEY)},
        captchaSiteKey:process.env.STOREFRONT_TURNSTILE_SITE_KEY??null});
      if(action==="catalog"&&account){const c=await storefrontCatalog();return json({outlet:c.outlet.name,delivery:c.delivery,products:c.products});}
      throw unauthorized();
    }
    if(req.headers.get("origin")!==config.origin || req.headers.get("sec-fetch-site")==="cross-site") throw new AppError(403,"Запрос не с витрины");
    const raw=await body(req);
    if(action==="start") {
      const d=start.parse(raw);const target=normalizeContact(d.channel,d.contact);
      if(d.mode==="link"&&!account)throw unauthorized();
      if(d.mode==="login"&&account)throw new AppError(409,"Сначала выйдите из текущего аккаунта");
      if(d.channel==="phone"){
        if(!process.env.STOREFRONT_SMS_RU_KEY || !process.env.STOREFRONT_TURNSTILE_SECRET)throw new AppError(503,"Вход по SMS пока не подключён");
        await verifyCaptcha(d.captcha,new URL(config.origin).hostname);
      }else if(!smtpConfigured())throw new AppError(503,"Вход по email пока не подключён");
      await guard(d.channel+":ip:"+tokenHash(clientIp(req)??"unknown"),12,900_000);
      await guard(d.channel+":contact:"+tokenHash(target),3,900_000);
      await guard(d.channel+":total",100,3600_000);
      return json(await startChallenge({channel:d.channel,contact:target,linkTo:d.mode==="link"?account:null,consent:d.consent,send:sendCode}));
    }
    if(action==="verify"){
      const d=verify.parse(raw);await guard("verify:"+d.id,8,600_000);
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
