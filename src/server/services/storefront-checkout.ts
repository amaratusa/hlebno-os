import { db } from "@/server/db";
import { AppError, badRequest, conflict, notFound } from "@/server/errors";
import { normalizePhone, tokenHash, type Buyer } from "./storefront-account";

function config() {
  return {outletId:process.env.STOREFRONT_OUTLET_ID??"",delivery:process.env.STOREFRONT_DELIVERY_REQUESTS==="1"};
}
export async function storefrontCatalog() {
  const {outletId,delivery}=config();
  const outlet=outletId? await db.outlet.findFirst({where:{id:outletId,status:"OPEN"},select:{id:true,name:true,address:true,legalEntityId:true}}):null;
  if(!outlet) throw new AppError(503,"Точка выдачи ещё не подключена");
  const items=await db.product.findMany({where:{showOnSite:true,isActive:true,isWeighted:false,priceKop:{gt:0},outletIds:{has:outletId}},
    orderBy:{name:"asc"},take:200,select:{id:true,name:true,priceKop:true}});
  return {outlet, delivery, products:items.map(p=>({id:p.id,name:p.name,priceKop:Number(p.priceKop)}))};
}
export type PickupOrder = {
  key:string; method:"pickup"|"delivery"; name:string; phone:string; address?:string; saveName?:boolean;
  items:{id:string; qty:number; priceKop:number}[];
};
export async function placeStorefrontOrder(buyer:Buyer, form:PickupOrder) {
  const externalId="web:"+tokenHash(buyer.id+":"+form.key);
  const orderSelect={number:true, status:true, totalKop:true, isDelivery:true} as const;
  const existing=await db.order.findFirst({where:{externalId,customerId:buyer.customerId,source:"SITE"},select:orderSelect});
  if(existing) return {...existing,totalKop:Number(existing.totalKop)};
  const {outlet,delivery,products}=await storefrontCatalog();
  const isDelivery=form.method==="delivery";
  if(isDelivery&&(!delivery||!form.address)) throw badRequest("Доставка ещё не подключена или адрес не указан");
  const phone=normalizePhone(form.phone);
  if(new Set(form.items.map(x=>x.id)).size!==form.items.length) throw badRequest("Товар повторяется в корзине");
  const lines=form.items.map(i=>{
    const p=products.find(p=>p.id===i.id);
    if(!p || p.priceKop!==i.priceKop) throw conflict("Изменилась цена или состав витрины. Обновите страницу.");
    return {productId:p.id,name:p.name,priceKop:BigInt(p.priceKop),qtyMilli:i.qty*1000,amountKop:BigInt(p.priceKop*i.qty)};
  });
  const totalKop=lines.reduce((n,l)=>n+l.amountKop,BigInt(0));
  const result=await db.$transaction(async tx=>{
    const previous=await tx.order.findFirst({where:{externalId,customerId:buyer.customerId},select:orderSelect});
    if(previous)return previous;
    if(form.saveName) await tx.customer.updateMany({where:{id:buyer.customerId,name:"",pdConsent:true},data:{name:form.name}});
    // An order phone and address are a snapshot for this recipient only.
    // They are not copied into account sign-in fields.
    return tx.order.create({data:{externalId,customerId:buyer.customerId,source:"SITE",legalEntityId:outlet.legalEntityId,outletId:outlet.id,
      recipientName:form.name,recipientPhone:phone,isDelivery,address:isDelivery?form.address:null,totalKop,
      comment:isDelivery?"Запрос доставки с сайта. Проверить зону и согласовать стоимость до подтверждения.":null,
      lines:{create:lines}},select:orderSelect});
  }).catch(async (err:unknown)=>{
    if(typeof err==="object"&&err&&"code" in err&&err.code==="P2002"){
      const previous=await db.order.findFirst({where:{externalId,customerId:buyer.customerId},select:orderSelect});
      if (previous) return previous;
    }throw err;
  });
  if(!result)throw notFound();
  return {...result,totalKop:Number(result.totalKop)};
}
