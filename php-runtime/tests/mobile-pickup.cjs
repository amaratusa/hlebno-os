const assert=require('node:assert/strict'), http=require('node:http'), fs=require('node:fs/promises'),path=require('node:path');
const {chromium,devices}=require('playwright-core');
const root=path.resolve(process.argv[2]||'mobile-tests-dist');
let current=null,placed=null,orderPayload=null,startPayload=null;
const account={email:'buyer@example.test',phone:null,name:null,card:{number:'QA-001001'}};
const item={id:'e1'.repeat(16),name:'Тестовый ржаной хлеб',priceKop:15000};
const server=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if (u.pathname.startsWith('/api/storefront-account/')) {
    const action=u.pathname.split('/').pop(), chunks=[];
    for await (const c of req) chunks.push(c);
    const txt=Buffer.concat(chunks).toString(),body=txt?JSON.parse(txt):undefined;
    let response;
    if (action==='session') response={privacy:'https://qa-shop.xlebno.ru/qa-privacy',privacyVersion:'qa-v1',methods:{email:true,phone:false},account:current};
    if (action==='start') {startPayload=body; response={id:'fixture-challenge',expiresIn:600};}
    if (action==='verify') {assert.equal(body.code,'284710');current=account;response={account};}
    if (action==='catalog') response={outlet:'Тестовая точка',pickupAddress:'Тестовая улица, 1',pickupHours:'09:00–18:00',delivery:false,products:[item]};
    if (action==='order') {orderPayload=body;placed={number:'12345',totalKop:30000,status:'NEW',isDelivery:false,createdAt:'2026-12-06T13:00:00Z'};response=placed;}
    if (action==='orders') response={orders:placed?[placed]:[]};
    if (action==='logout'){current=null;response={ok:true};}
    if (!response){res.writeHead(404).end();return;}
    return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(response));
  }
  const f=path.resolve(root,'.'+u.pathname);
  if(!f.startsWith(root+'/'))return res.writeHead(404).end();
  try {
    const type={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'}[path.extname(f)]||'application/octet-stream';
    const data=await fs.readFile(f); res.writeHead(200,{'content-type':type}).end(data);
  } catch {res.writeHead(404).end();}
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
   browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
   const {defaultBrowserType,...phone}=devices['iPhone 13'];
   const ctx=await browser.newContext(phone);
   const page=await ctx.newPage();page.setDefaultTimeout(8500);const errors=[];page.on('pageerror',e=>errors.push(String(e)));
   await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
   await page.goto(origin+'/buyer.html');
   async function noOverflow(label){const r=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);assert.ok(r[0]<=r[1]+1,label+' '+r.join('/'));}
   await page.getByRole('textbox',{name:'Электронная почта'}).fill('buyer@example.test');
   await noOverflow('email');
   await page.getByRole('checkbox').check();
   await page.getByRole('button',{name:'Получить код'}).click();
   await page.locator('input[name=code]').waitFor();
   assert.deepEqual(startPayload,{channel:'email',contact:'buyer@example.test',mode:'login',consent:true,policyVersion:'qa-v1'});
   await page.locator('input[name=code]').fill('284710');
   await page.getByRole('button',{name:'Войти',exact:true}).click();
   await page.getByText('QA-001001',{exact:false}).first().waitFor();
   await noOverflow('card');
   await page.getByRole('button',{name:'Новый заказ'}).click();
   await page.getByText('Адрес: Тестовая улица, 1',{exact:true}).waitFor();
   await page.getByText('Часы выдачи: 09:00–18:00',{exact:true}).waitFor();
   const add=page.getByRole('button',{name:'Добавить: Тестовый ржаной хлеб'});
   await add.click();await add.click();
   await page.getByRole('textbox',{name:'Имя получателя'}).fill('Тестовый покупатель');
   await page.getByRole('textbox',{name:'Телефон получателя'}).fill('+12025550199');
   await noOverflow('checkout');
   await page.getByRole('button',{name:'Отправить заказ'}).click();
   await page.getByText(/Заказ №12345/).first().waitFor();
   assert.equal(orderPayload.method,'pickup');assert.match(orderPayload.key,/^[a-f0-9-]{36}$/);assert.equal(orderPayload.items[0].qty,2);
   await noOverflow('receipt');
   assert.deepEqual(errors,[]);
   const live=await ctx.newPage();live.setDefaultTimeout(8500);
   let consentUrl='https://xlebno.ru/consent-v1.html';
   await live.route('**/*',async r=>{
     const u=new URL(r.request().url());
     if(u.origin!=='https://xlebno.ru')return r.abort();
     if(u.pathname==='/api/storefront-account/session')return r.fulfill({json:{
       privacy:'https://xlebno.ru/privacy-v1.html',privacyVersion:'v1', consentUrl,
       methods:{email:true,phone:false},account:null
     }});
     return r.fulfill({response:await r.fetch({url:origin+u.pathname+u.search})});
   });
   await live.goto('https://xlebno.ru/buyer.html');
   await live.getByRole('heading',{name:'Вход',exact:true}).waitFor();
   assert.equal(await live.getByRole('button',{name:'По телефону',exact:true}).isEnabled(),false);
   assert.equal(await live.getByRole('button',{name:'По почте',exact:true}).getAttribute('aria-current'),'true');
   assert.equal(await live.getByRole('link',{name:'Корзина',exact:true}).getAttribute('href'),'buyer.html#checkout');
   assert.equal(await live.getByText('Код 1234',{exact:false}).count(),0);
   await live.getByRole('button',{name:'Меню',exact:true}).click();
   const drawer=live.locator('#drawer');
   assert.equal(await drawer.locator('nav a').count(),1);
   assert.equal(await drawer.locator('nav a').textContent(),'Каталог');
   const accountCard=drawer.locator('.drawer-account'), cartCard=drawer.locator('.drawer-cart');
   assert.equal(await accountCard.getAttribute('href'),'buyer.html');
   assert.equal(await cartCard.getByRole('link',{name:'Корзина'}).getAttribute('href'),'buyer.html#checkout');
   const firstCard=await accountCard.boundingBox(), secondCard=await cartCard.boundingBox();
   assert.ok(firstCard&&secondCard&&firstCard.y > 300 && Math.abs(firstCard.y-secondCard.y)<2);
   assert.equal(await drawer.getByText('Пусто',{exact:true}).count(),1);
   await live.getByRole('button',{name:'Закрыть меню'}).click();
   await drawer.waitFor({state:'hidden'});
   const checkbox=live.getByRole('checkbox');
   await checkbox.waitFor();
   assert.equal(await checkbox.isChecked(),false);
   assert.match(await checkbox.locator('..').getByRole('link').getAttribute('href'),/\/consent-v1\.html$/);
   const privacy=live.getByRole('link',{name:'Политика обработки персональных данных',exact:true});
   assert.match(await privacy.getAttribute('href'),/\/privacy-v1\.html$/);
   assert.equal(await checkbox.locator('..').getByRole('link',{name:'Политика обработки персональных данных',exact:true}).count(),0);
   consentUrl=undefined;
   await live.reload();
   await live.getByText('Вход пока недоступен',{exact:true}).waitFor();
   assert.equal(await live.getByRole('checkbox').count(),0);
   console.log('LIVE_CONSENT_UI_PASS simulated domain; distinct links, unchecked consent, missing consent blocks login');
   console.log('MOBILE_UI_PASS simulated iPhone 13 chromium; fixture API; email UI, card, cart, pickup, history; no horizontal overflow');
  }finally{if(browser)await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
