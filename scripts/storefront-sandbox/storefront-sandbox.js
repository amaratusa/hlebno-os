(function () {
  const form=document.querySelector("#sandbox-form");
  const info=document.querySelector("#sandbox-info");
  const msg=document.querySelector("#sandbox-message");
  if(!form||!info||!msg) return;
  const money=new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",maximumFractionDigits:0});
  const fmt=kop=>money.format(kop/100);
  const el=(tag,value)=>{const e=document.createElement(tag);if(value)e.textContent=value;return e};
  // A reload/retry of the same cart keeps its identifier; a completed order clears it.
  let pending;
  try { pending=JSON.parse(sessionStorage.getItem("hlebno-sandbox-pending")); } catch { /* no storage */ }
  const cart=window.HlebnoCart?.lines()??[];
  fetch("/api/storefront-sandbox").then(async res=>{
    const data=await res.json();
    if(!res.ok) throw Error(data.error);
    info.textContent=data.outlet+" · Цены берутся из ОС. Можно заказать только три тестовых хлеба.";
    const inputs=[];
    for(const item of data.products) {
      const label=el("label",item.name+" · "+fmt(item.priceKop));
      const qty=el("input");
      qty.type="number";qty.min=0;qty.max=10;qty.step=1;qty.required=true;
      qty.value=String(Math.min(10,cart.find(line=>line.id===item.key)?.qty??0));
      label.append(qty);form.append(label);inputs.push({item,qty});
    }
    if (cart.some(line=>!data.products.some(p=>p.key===line.id))) {
      msg.textContent="Нетестовые позиции из корзины здесь не добавлены.";
    }
    const total=el("strong");const button=el("button","Отправить тестовый заказ");button.type="submit";button.className="btn";
    const items=()=>inputs.map(({item,qty})=>({key:item.key,qty:Number(qty.value),unitPriceKop:item.priceKop})).filter(i=>i.qty>0);
    function update() {
      const lines=items();
      total.textContent="Итого: "+fmt(lines.reduce((sum,i)=>sum+i.qty*i.unitPriceKop,0));
      button.disabled=!lines.length;
    }
    form.addEventListener("input",update);update();form.append(total,button);form.hidden=false;
    form.addEventListener("submit",async ev=>{
      ev.preventDefault();
      if(button.disabled) return;
      button.disabled=true;
      inputs.forEach(({qty})=>qty.disabled=true);
      msg.textContent="Отправляю в учебную ОС…";
      const selection=items();
      const signature=JSON.stringify(selection);
      if(pending?.signature!==signature) pending={signature,key:crypto.randomUUID()};
      try {sessionStorage.setItem("hlebno-sandbox-pending",JSON.stringify(pending));} catch { /* no storage */ }
      try {
        const res=await fetch("/api/storefront-sandbox",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:pending.key,items:selection})});
        const order=await res.json();
        if(!res.ok) throw Error(order.error||"Заказ не принят");
        pending=null;
        try {sessionStorage.removeItem("hlebno-sandbox-pending")} catch { /* no storage */ }
        form.hidden=true;msg.textContent="Заказ №"+order.number+" появился в ХЛЕБНО ОС · "+fmt(order.totalKop)+". ";
        const link=el("a","Открыть заказ в ОС");link.href="/orders/"+encodeURIComponent(order.id);link.className="btn ghost sm";msg.append(link);
        const repeat=el("a","Создать ещё один");repeat.href="checkout.html";repeat.className="btn ghost sm";msg.append(" ",repeat);
      }catch(e){
        msg.textContent=e.message||"Не удалось подтвердить заказ. Повторите с той же корзиной.";
        inputs.forEach(({qty})=>qty.disabled=false);
        update();
      }
    });
  }).catch(e=>{info.textContent=e.message||"Не удалось загрузить учебную ОС";});
})();
