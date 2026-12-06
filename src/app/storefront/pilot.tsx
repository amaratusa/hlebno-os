"use client";
import Script from "next/script";
import { useEffect, useRef, useState, type FormEvent } from "react";

type Method="email"|"phone";
type Account={name:string|null;email:string|null;phone:string|null;card:{number:string;tier:string;bonusBalance:0}};
type Config={account:Account|null;privacy:string;methods:Record<Method,boolean>;captchaSiteKey:string|null};
type Catalog={outlet:string;delivery:boolean;products:{id:string;name:string;priceKop:number}[]};
type Widget={render(node:HTMLElement,opts:{sitekey:string;action:string;callback:(v:string)=>void;"expired-callback":()=>void}):string;remove(id:string):void;reset(id:string):void};
const money=(sum:number)=>new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB"}).format(sum/100);
const box="grid gap-3 rounded-2xl border border-[#b9aa9d]/30 p-5";
const input="w-full rounded-lg border border-[#b9aa9d]/50 bg-transparent px-3 py-2";
const button="rounded-lg bg-[#34231a] px-4 py-3 font-medium text-white disabled:opacity-40";
async function call<T>(action:string,data?:unknown):Promise<T>{
  const res=await fetch("/api/storefront-account/"+action,data===undefined?{cache:"no-store"}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  const body=await res.json();
  if(!res.ok)throw Error(body.error || "Не удалось выполнить действие");
  return body as T;
}

export function BuyerPilot(){
  const [config,setConfig]=useState<Config|null>(null);
  const [account,setAccount]=useState<Account|null>(null);
  const [catalog,setCatalog]=useState<Catalog|null>(null);
  const [method,setMethod]=useState<Method>("email");
  const [contact,setContact]=useState("");
  const [consent,setConsent]=useState(false);
  const [challenge,setChallenge]=useState("");
  const [code,setCode]=useState("");
  const [msg,setMsg]=useState("");
  const [busy,setBusy]=useState(false);
  const [link,setLink]=useState(false);
  const [qty,setQty]=useState<Record<string,number>>({});
  const [captcha,setCaptcha]=useState("");
  const [js,setJs]=useState(false);
  const mount=useRef<HTMLDivElement>(null);
  const wid=useRef<string|null>(null);
  const attempt=useRef<{signature:string,key:string}|null>(null);
  useEffect(()=>{let cancel=false;
    call<Config>("session").then(c=>{if(cancel)return;setConfig(c);setAccount(c.account);setMethod(c.methods.email?"email":"phone");}).catch(e=>{if(!cancel)setMsg(e.message);});
    return()=>{cancel=true;};
  },[]);
  const showChallenge=!!config?.captchaSiteKey && method==="phone" && !challenge && (!account||link);
  useEffect(()=>{
    const w=(window as Window&{turnstile?:Widget}).turnstile;
    if(!js||!showChallenge||!mount.current||!config?.captchaSiteKey||!w)return;
    const id=w.render(mount.current,{sitekey:config.captchaSiteKey,action:"buyer_sms",callback:setCaptcha,"expired-callback":()=>setCaptcha("")});
    wid.current=id;
    return()=>{w.remove(id);wid.current=null;};
  },[js,showChallenge,config]);
  useEffect(()=>{if(!account)return;let stop=false;
    call<Catalog>("catalog").then(c=>{if(!stop)setCatalog(c);}).catch(e=>{if(!stop)setMsg(e.message);});
    return()=>{stop=true;};
  },[account]);
  async function action(fn:()=>Promise<void>){
    if(busy)return;setBusy(true);setMsg("");
    try{await fn();}catch(e){setMsg(e instanceof Error?e.message:"Не удалось выполнить действие");}finally{setBusy(false);}
  }
  async function access(e:FormEvent){
    e.preventDefault();
    void action(async()=>{
      if(!challenge){
        try{const d=await call<{id:string}>("start",{channel:method,contact,mode:account?"link":"login",consent,captcha:captcha||undefined});setChallenge(d.id);setMsg("Код отправлен. Действует 10 минут.");}
        finally{setCaptcha("");const w=(window as Window&{turnstile?:Widget}).turnstile;if(w&&wid.current)w.reset(wid.current);}
      }else{
        const d=await call<{account:Account}>("verify",{id:challenge,code});
        setAccount(d.account);setCode("");setContact("");setChallenge("");setLink(false);
      }
    });
  }
  async function checkout(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const f=new FormData(e.currentTarget);
    void action(async()=>{
      const items=(catalog?.products??[]).filter(p=>qty[p.id]>0).map(p=>({id:p.id,qty:qty[p.id],priceKop:p.priceKop}));
      const payload={items,name:String(f.get("name")??""),saveName:!!f.get("saveName"),phone:String(f.get("phone")??""),method:f.get("delivery")?"delivery":"pickup",address:String(f.get("address")??"")||undefined};
      const signature=JSON.stringify(payload);
      if(attempt.current?.signature!==signature) attempt.current={signature,key:crypto.randomUUID()};
      const order=await call<{number:number;isDelivery:boolean}>("order",{...payload,key:attempt.current.key});
      attempt.current=null;setQty({});
      setMsg(order.isDelivery?`Заявка №${order.number} записана. Адрес и стоимость доставки подтвердит пекарня.`:`Заказ №${order.number} записан. Оплата при получении.`);
    });
  }
  return <main className="min-h-screen bg-[#f4efe7] text-[#261d16]">
    <div className="mx-auto grid max-w-xl gap-6 p-5 sm:p-9">
    {config?.captchaSiteKey&&<Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" onReady={()=>setJs(true)}/>}
    <div><p className="text-sm font-semibold tracking-widest">ХЛЕБНО</p><h1 className="text-3xl font-semibold">Кабинет покупателя</h1></div>
    {!config&&!msg&&<p>Загрузка…</p>}
    {account&&<section className={box}>
      <h2 className="text-xl font-semibold">{account.name||"Ваш профиль"}</h2>
      <p>Телефон: {account.phone||"не подтверждён"}</p><p>Почта: {account.email||"не подтверждена"}</p>
      <div className="rounded-xl bg-[#decaa8] px-4 py-3"><p className="font-semibold">Карта «{account.card.tier}»</p><p>{account.card.number}</p><p>0 бонусов. Программа ещё не подключена.</p></div>
      {!link&&(!account.email||!account.phone)&&<button className={button} onClick={()=>{setMethod(account.email?"phone":"email");setLink(true);setMsg("");}}>Добавить {account.email?"телефон":"почту"}</button>}
      <button className="text-left underline" disabled={busy} onClick={()=>void action(async()=>{await call("logout",{});setAccount(null);setCatalog(null);setLink(false);setChallenge("");setQty({});attempt.current=null;})}>Выйти</button>
    </section>}
    {config&&(!account||link)&&<form className={box} onSubmit={access}>
      <h2 className="text-xl font-semibold">{link?"Подтвердить новый контакт":"Войти или зарегистрироваться"}</h2>
      {!config.methods.email&&!config.methods.phone?<p>Отправка кодов пока не настроена.</p>:null}
      {!challenge?<>
        {!link&&<label>Способ входа<select className={input} value={method} onChange={e=>{setMethod(e.target.value as Method);setContact("");setCaptcha("");}}>
          <option value="email" disabled={!config.methods.email}>Электронная почта</option><option value="phone" disabled={!config.methods.phone}>SMS</option></select></label>}
        <label>{method==="email"?"Почта":"Мобильный телефон"}<input className={input} required type={method==="email"?"email":"tel"} value={contact} onChange={e=>setContact(e.target.value)}/></label>
        {showChallenge&&<div ref={mount}/>}
        {!account&&<label className="flex gap-2"><input type="checkbox" required checked={consent} onChange={e=>setConsent(e.target.checked)}/><span>Согласен на обработку данных для аккаунта и заказов. <a className="underline" href={config.privacy}>Условия</a></span></label>}
      </>:<><label>Код из шести цифр<input className={input} required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/></label>
      <button type="button" className="text-left underline" onClick={()=>{setChallenge("");setCode("");setCaptcha("");}}>Изменить контакт или запросить новый код</button></>}
      <button className={button} disabled={busy||!challenge&&(!config.methods[method]||method==="phone"&&!captcha)}>{challenge?"Подтвердить код":"Получить код"}</button>
    </form>}
    {account&&catalog&&<form className={box} onSubmit={checkout}>
      <h2 className="text-xl font-semibold">Оформление заказа</h2><p>{catalog.outlet}</p>
      {catalog.products.map(p=><label key={p.id} className="flex items-center justify-between gap-4"><span>{p.name} · {money(p.priceKop)}</span><input aria-label={"Количество: "+p.name} type="number" className={input+" max-w-20"} min={0} max={10} value={qty[p.id]??0} onChange={e=>setQty(x=>({...x,[p.id]:Number(e.target.value)}))}/></label>)}
      <label>Имя получателя<input className={input} name="name" required maxLength={120} autoComplete="name" defaultValue={account.name??""}/></label>
      {!account.name&&<label><input type="checkbox" name="saveName"/> Это моё имя, сохранить в профиле</label>}
      <label>Телефон получателя<input className={input} required name="phone" type="tel" maxLength={30} autoComplete="tel" defaultValue={account.phone??""}/></label>
      {!account.phone&&<p>Чтобы сохранить номер для входа, подтвердите его через «Добавить телефон».</p>}
      {catalog.delivery&&<><label><input type="checkbox" name="delivery"/> Запросить доставку</label>
      <label>Адрес доставки<input className={input} name="address" maxLength={500} autoComplete="street-address"/></label><p>Зону и стоимость доставки уточнит пекарня. Онлайн-оплаты нет.</p></>}
      <button className={button} disabled={busy||!Object.values(qty).some(x=>x>0)}>Отправить заказ</button>
    </form>}
    {msg&&<p role="status" className="rounded-xl border border-[#b9aa9d] p-3">{msg}</p>}
    </div>
  </main>;
}
