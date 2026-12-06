import assert from "node:assert/strict";
import { db } from "../src/server/db";
import { accountFor, profile, startChallenge, verifyChallenge } from "../src/server/services/storefront-account";
import { placeStorefrontOrder } from "../src/server/services/storefront-checkout";
import { listResource } from "../src/server/services/resource";
import { customerDef } from "../src/server/services/ops/commerce";
import type { AuthCtx } from "../src/server/auth/context";

const url=new URL(process.env.DATABASE_URL??"file:///");
assert.equal(url.hostname,"127.0.0.1");
assert.equal(url.pathname,"/storefront_accounts_test");
const eid="acct-check-entity", own="acct-check-own", other="acct-check-other";
process.env.STOREFRONT_ACCOUNT_ENABLED="1";
process.env.STOREFRONT_SYNTHETIC_ONLY="1";
process.env.STOREFRONT_ORIGIN="https://storefront-check.example.test";
process.env.STOREFRONT_PRIVACY_URL="https://storefront-check.example.test/privacy";
process.env.STOREFRONT_PRIVACY_VERSION="fixture-1";
process.env.STOREFRONT_OTP_SECRET="fixture-only-session-secret-accounts-2026";
process.env.STOREFRONT_OUTLET_ID=own;
process.env.STOREFRONT_DELIVERY_REQUESTS="1";
const code=new Map<string,string>();
async function send(_kind:"email"|"phone",to:string,value:string){code.set(to,value);}
async function proof(email:string) {
  const d=await startChallenge({channel:"email",contact:email,linkTo:null,consent:true,send});
  return verifyChallenge(d.id,code.get(email)!,null);
}
async function test(){
  assert.equal(await db.legalEntity.count(),0,"Use an empty migrated fixture database");
  await db.legalEntity.create({data:{id:eid,name:"Учебное юрлицо"}});
  for(const id of [own,other])await db.outlet.create({data:{id,legalEntityId:eid,name:id,city:"Тест",status:"OPEN"}});
  await db.product.create({data:{id:"acct-check-bread",name:"Роггенмишброт",priceKop:32000,showOnSite:true,outletIds:[own]}});
  const a=await proof("testone@example.invalid");
  assert.ok(await accountFor(a.token));
  assert.equal(profile(a.account).name,null);
  assert.equal(profile(a.account).card.bonusBalance,0);
  const repeat=await proof("testone@example.invalid");
  assert.equal(repeat.account.customerId,a.account.customerId);
  assert.equal(repeat.account.cardNumber,a.account.cardNumber);
  assert.equal(await db.customer.count(),1);
  const phone=await startChallenge({channel:"phone",contact:"8 900 000-00-01",linkTo:a.account,consent:false,send});
  const c=code.get("+79000000001")!;
  await assert.rejects(verifyChallenge(phone.id,"999999"===c?"999998":"999999",a.account));
  const linked=await verifyChallenge(phone.id,c,a.account);
  assert.equal(linked.account.phone,"+79000000001");
  assert.equal(linked.account.customerId,a.account.customerId);
  assert.equal(linked.account.cardNumber,a.account.cardNumber);
  await assert.rejects(verifyChallenge(phone.id,c,a.account));
  const second=await proof("testtwo@example.invalid");
  const clash=await startChallenge({channel:"phone",contact:"+79000000001",linkTo:second.account,consent:false,send});
  await assert.rejects(verifyChallenge(clash.id,code.get("+79000000001")!,second.account));
  assert.equal((await db.storefrontAccount.findUniqueOrThrow({where:{id:second.account.id}})).phone,null);
  const pickup={key:"fixture-delivery",method:"delivery" as const,name:"Получатель",phone:"+79000000002",address:"Только тест",
    items:[{id:"acct-check-bread",qty:2,priceKop:32000}]};
  const first=await placeStorefrontOrder(linked.account,pickup);
  const retry=await placeStorefrontOrder(linked.account,pickup);
  assert.equal(first.totalKop,64000);
  assert.equal(first.number,retry.number);
  const saved=await db.order.findUniqueOrThrow({where:{number:first.number}});
  assert.equal(saved.recipientPhone,"+79000000002");
  assert.equal(saved.recipientName,"Получатель");
  assert.equal(saved.status,"NEW");
  assert.equal(saved.paymentStatus,"UNPAID");
  const buyerAfter=await db.customer.findUniqueOrThrow({where:{id:a.account.customerId}});
  assert.equal(buyerAfter.phone,"+79000000001");
  assert.equal(buyerAfter.name,"");
  async function manager(id:string,outletId:string) {
    const u=await db.user.create({data:{email:id+"@example.invalid",name:"Тест",role:"OUTLET_MANAGER",passwordHash:"fixture-only"}});
    await db.employee.create({data:{userId:u.id,legalEntityId:eid,outletId,fullName:"Тест",position:"Управляющий"}});
    return {user:{id:u.id,role:"OUTLET_MANAGER"},permissions:new Set(["customers.view"]),legalEntityIds:[eid],twoFactorPending:false} as unknown as AuthCtx;
  }
  const ownRows=await listResource(await manager("acct-own",own),customerDef);
  const otherRows=await listResource(await manager("acct-other",other),customerDef);
  assert.equal(ownRows.length,1);assert.equal(otherRows.length,0);
  assert.equal(ownRows[0]?.id,a.account.customerId);
  console.log("Verified: one card per account, same profile after contact linking, OTP replay rejected, duplicate contact rejected, delivery snapshot kept separate, no duplicate order, managers scoped by outlet.");
}
test().finally(()=>db.$disconnect()).catch(e=>{console.error(e);process.exitCode=1;});
