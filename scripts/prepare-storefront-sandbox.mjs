import {execFileSync} from "node:child_process";
import {cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
if (process.env.HLEBNO_STOREFRONT_SANDBOX !== "1") throw Error("Test site requires the explicit sandbox flag");
const ref="95b23dc6a55d0d35247cdbecfc08f04e6a794bc2";
const temp=mkdtempSync(join(tmpdir(),"hlebno-storefront-source-"));
try {
  execFileSync("git",["init","-q",temp]);
  execFileSync("git",["-C",temp,"fetch","-q","--depth=1","https://github.com/amaratusa/hlebno-site.git",ref],{timeout:45000});
  if(execFileSync("git",["-C",temp,"rev-parse","FETCH_HEAD"],{encoding:"utf8"}).trim()!==ref) throw Error("Unexpected storefront snapshot");
  execFileSync("git",["-C",temp,"checkout","-q","--detach","FETCH_HEAD"]);
  const root="public/site-test";
  mkdirSync(root,{recursive:true});
  for (const f of readdirSync(temp)) {
    if (/^[a-z0-9-]+\.html$/.test(f)||["css","js","fonts","img","favicon.ico"].includes(f)) cpSync(join(temp,f),join(root,f),{recursive:true});
  }
  const checkout=join(root,"checkout.html");
  const original=readFileSync(checkout,"utf8");
  if(!original.includes("<div data-checkout></div>")) throw Error("Checkout entry not found");
  writeFileSync(checkout,original
    .replace("<div data-checkout></div>",`<section class="page wrap" style="max-width:650px;padding-bottom:40px">
  <h1>Тестовый самовывоз</h1>
  <p class="lead">Проверка связки с ХЛЕБНО ОС. Деньги не списываются; не вводите реальные контакты.</p>
  <div class="note info" id="sandbox-info" role="status">Загружаю ассортимент из учебной ОС…</div>
  <form id="sandbox-form" hidden></form>
  <p id="sandbox-message" role="status" style="margin:12px 0"></p>
  <p><a class="btn ghost sm" href="index.html">На витрину</a> <a class="btn ghost sm" href="/orders">Заказы в ОС</a></p>
</section>`)
    .replace("</body>",'<script src="js/storefront-sandbox.js"></script></body>'));
  cpSync("scripts/storefront-sandbox/storefront-sandbox.js",join(root,"js/storefront-sandbox.js"));
  const home=join(root,"index.html");
  const h=readFileSync(home,"utf8");
  writeFileSync(home,h.replace('Смотреть каталог</a></div>','Смотреть каталог</a> <a class="btn ghost sm" href="checkout.html">Тестовый заказ</a></div>'));
} finally { rmSync(temp,{recursive:true,force:true}); }
