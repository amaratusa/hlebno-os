import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import { PrismaClient } from "../src/generated/prisma/client";

const url = new URL(process.env.DATABASE_URL ?? "file:///");
const remoteAllowed = process.env.HLEBNO_STOREFRONT_DB_HOST === url.hostname && url.hostname.endsWith(".neon.tech");
const localAllowed = !process.env.VERCEL && process.env.HLEBNO_STOREFRONT_LOCAL === "1" && url.hostname === "127.0.0.1" && url.pathname === "/storefront_sandbox";
const pass = process.env.HLEBNO_STOREFRONT_PASSWORD;
if (process.env.HLEBNO_STOREFRONT_SANDBOX !== "1" || !(remoteAllowed || localAllowed) || !pass || pass.length < 16) {
  throw new Error("Refusing to seed outside the designated storefront sandbox.");
}
const db = new PrismaClient({adapter:new PrismaPg({connectionString:url.href})});
const eid="storefront-sandbox-entity", oid="storefront-sandbox-pickup";
const breads=[
  ["roggenmischbrot","Роггенмишброт",32000,750],
  ["bauernbrot","Бауэрнброт",34000,800],
  ["dinkelbrot","Динкельброт",36000,750],
] as const;
async function main() {
  if (await db.legalEntity.count({where:{id:{not:eid}}})) throw new Error("Database is not an empty or existing storefront sandbox");
  await db.legalEntity.upsert({where:{id:eid},update:{},create:{id:eid,name:"ХЛЕБНО · учебная компания",status:"ACTIVE"}});
  await db.outlet.upsert({where:{id:oid},update:{},create:{id:oid,legalEntityId:eid,name:"ХЛЕБНО · тестовый самовывоз",city:"Санкт-Петербург",status:"OPEN"}});
  for (const [i,[key,name,priceKop,weightGrams]] of breads.entries()) {
    const id="storefront-product-"+key;
    await db.product.upsert({where:{id},update:{},create:{id,name,sku:"TEST-"+(i+1),prevSku:"SITE-DEMO-"+key,priceKop,weightGrams,showOnSite:true,outletIds:[oid]}});
  }
  const email="manager@hlebno-test.example";
  const u=await db.user.upsert({where:{email},update:{},create:{email,name:"Управляющий тестовой точки",role:"OUTLET_MANAGER",passwordHash:await bcrypt.hash(pass!,12)}});
  await db.userLegalEntity.upsert({where:{userId_legalEntityId:{userId:u.id,legalEntityId:eid}},update:{},create:{userId:u.id,legalEntityId:eid}});
  const employee=await db.employee.findUnique({where:{userId:u.id}});
  if (!employee) await db.employee.create({data:{userId:u.id,legalEntityId:eid,outletId:oid,fullName:"Управляющий тестовой точки",position:"Управляющий",status:"ACTIVE"}});
  console.log("Sandbox ready: three products, one pickup point, one scoped manager.");
}
main().finally(()=>db.$disconnect()).catch(e=>{console.error(e instanceof Error?e.name:"SeedError");process.exitCode=1});
