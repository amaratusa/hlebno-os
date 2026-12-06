import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { db } from "@/server/db";
import { AppError, badRequest, conflict, forbidden, unauthorized } from "@/server/errors";
import { permitsSyntheticStorefront } from "./storefront-collection-hold";

export type Channel = "email" | "phone";
export const SESSION_TTL = 7 * 86400;
export const COOKIE = "__Host-hlebno_buyer";
const fixture = () => process.env.NODE_ENV === "test";
export function pilotSettings() {
  if (process.env.STOREFRONT_ACCOUNT_ENABLED !== "1") throw new AppError(404, "Витрина не подключена");
  const secret = process.env.STOREFRONT_OTP_SECRET, origin = process.env.STOREFRONT_ORIGIN,
    privacy = process.env.STOREFRONT_PRIVACY_URL, version = process.env.STOREFRONT_PRIVACY_VERSION;
  if (!secret || secret.length < 32 || !origin || !privacy || !version || !/^https:\/\//.test(privacy)) {
    throw new AppError(503, "Витрина ещё не настроена");
  }
  // Only one explicitly configured first-party storefront origin.
  try {
    const site = new URL(origin), policy = new URL(privacy);
    if (site.origin !== origin || (!fixture() && site.protocol !== "https:") ||
        policy.origin !== site.origin || policy.username || policy.password) throw new Error("bad config");
  } catch {
    throw new AppError(503, "Витрина ещё не настроена");
  }
  if (!permitsSyntheticStorefront(origin)) throw new AppError(503, "Регистрация на витрине пока недоступна");
  return {secret, origin, privacy, version};
}
export function normalizePhone(value: string) {
  if (!/^[+\d() -]+$/.test(value)) throw badRequest("Укажите телефон в формате +7");
  const digits = value.replace(/\D/g, "").replace(/^8(?=\d{10}$)/,"7");
  if (!/^7\d{10}$/.test(digits)) throw badRequest("Укажите телефон в формате +7");
  return "+" + digits;
}
export function normalizeContact(kind: Channel, value: string) {
  if (kind === "phone") return normalizePhone(value.trim());
  const email = value.trim().toLowerCase();
  if (email.length>254 || !/^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) throw badRequest("Укажите корректный email");
  return email;
}
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
function codeHash(id: string, code: string) {
  return createHmac("sha256",pilotSettings().secret).update(id+":"+code).digest("hex");
}
const select = {id:true,customerId:true,email:true,phone:true,cardNumber:true,customer:{select:{name:true,pdConsent:true}}} as const;
export async function accountFor(token: string|undefined) {
  if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return null;
  const s=await db.storefrontSession.findUnique({where:{tokenHash:tokenHash(token)},select:{expiresAt:true,account:{select}}});
  return s && s.expiresAt > new Date() && s.account.customer.pdConsent ? s.account : null;
}
export type Buyer = NonNullable<Awaited<ReturnType<typeof accountFor>>>;
export function profile(a: Buyer) {
  return {name:a.customer.name || null,email:a.email,phone:a.phone,card:{number:a.cardNumber,tier:"Мякиш",bonusBalance:0}};
}
export async function startChallenge(input:{channel:Channel;contact:string;linkTo:Buyer|null;consent:boolean;send:(channel:Channel,to:string,code:string)=>Promise<void>}) {
  const contact=normalizeContact(input.channel,input.contact);
  const {version}=pilotSettings();
  if (!input.linkTo && !input.consent) throw badRequest("Подтвердите условия обработки данных");
  const id=randomUUID(),code=String(randomInt(0,1_000_000)).padStart(6,"0");
  const now=new Date();
  await db.storefrontChallenge.deleteMany({where:{expiresAt:{lt:now},contact}});
  await db.storefrontChallenge.updateMany({where:{contact,channel:input.channel,accountId:input.linkTo?.id??null,used:false},data:{used:true}});
  await db.storefrontChallenge.create({data:{id,channel:input.channel,contact,accountId:input.linkTo?.id,codeHash:codeHash(id,code),consentVersion:input.linkTo?null:version,expiresAt:new Date(Date.now()+600_000)}});
  try {
    await input.send(input.channel,contact,code);
  } catch {
    await db.storefrontChallenge.deleteMany({where:{id}});
    throw new AppError(503,"Не удалось отправить код. Попробуйте позже.");
  }
  return {id,expiresIn:600};
}
export async function verifyChallenge(id:string, code:string, current:Buyer|null) {
  const now=new Date();
  const ch=await db.storefrontChallenge.findUnique({where:{id}});
  if(!ch || ch.used || ch.expiresAt<=now || ch.attempts>=5 || ch.accountId && ch.accountId!==current?.id) throw badRequest("Запросите новый код");
  const correct=timingSafeEqual(Buffer.from(ch.codeHash,"hex"),Buffer.from(codeHash(id,code),"hex"));
  if(!correct){
    await db.storefrontChallenge.updateMany({where:{id,used:false,expiresAt:{gt:now},attempts:{lt:5}},data:{attempts:{increment:1}}});
    throw badRequest("Код не подошёл");
  }
  const field=ch.channel==="email"?"email":"phone";
  const token=randomBytes(32).toString("base64url");
  const a=await db.$transaction(async tx=>{
    if(!(await tx.storefrontChallenge.updateMany({where:{id,used:false,expiresAt:{gt:now},attempts:{lt:5}},data:{used:true}})).count) throw badRequest("Запросите новый код");
    const owner=await tx.storefrontAccount.findUnique({where:{[field]:ch.contact} as {phone:string}|{email:string},select});
    let account:Buyer;
    if(ch.accountId) {
      if(!current) throw unauthorized();
      if(owner && owner.id!==current.id) throw conflict("Контакт уже подтверждён в другом аккаунте. Автоматического объединения нет.");
      if(current[field] && current[field]!==ch.contact) throw conflict("Изменение подтверждённого контакта требует отдельной проверки.");
      account=await tx.storefrontAccount.update({where:{id:current.id},data:{[field]:ch.contact,customer:{update:{[field]:ch.contact}}},select});
    } else {
      if (current && owner?.id!==current.id) throw forbidden("Для добавления контакта используйте настройки аккаунта");
      if (owner) account=owner;
      else {
        if(!ch.consentVersion || ch.consentVersion!==pilotSettings().version) throw badRequest("Подтвердите актуальные условия");
        account=await tx.storefrontAccount.create({data:{[field]:ch.contact,consentVersion:ch.consentVersion,
          cardNumber:"HL-"+randomBytes(8).toString("hex").toUpperCase(),
          customer:{create:{name:"",pdConsent:true,pdConsentAt:now,[field]:ch.contact}}},select});
      }
    }
    if (!account.customer.pdConsent) throw forbidden("Доступ к аккаунту отозван");
    await tx.storefrontSession.create({data:{accountId:account.id,tokenHash:tokenHash(token),expiresAt:new Date(Date.now()+SESSION_TTL*1000)}});
    return account;
  }).catch((e:unknown)=>{if (typeof e==="object" && e && "code" in e && e.code==="P2002") throw conflict("Контакт уже привязан. Запросите новый код.");throw e;});
  return {account:a,token};
}
