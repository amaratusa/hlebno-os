
import { execFileSync } from "node:child_process";
import pg from "pg";
import bcrypt from "bcryptjs";

const env=process.env;
const email="excel-owner@hlebno.test";
const companyId="recipe-example-only-company";
const ownerId="recipe-example-only-owner";
const stock=[
  ["recipe-example-flour","Мука пшеничная","кг",8500],
  ["recipe-example-butter","Масло сливочное 82,5%","кг",115000],
  ["recipe-example-egg","Яйцо куриное","кг",16000],
  ["recipe-example-salt","Соль","кг",7000],
  ["recipe-example-sugar","Сахар","кг",8500],
  ["recipe-example-water","Вода","л",300],
];
function fail(msg) {console.error("Recipe test stand: "+msg);process.exit(1);}
if(env.HLEBNO_RECIPE_STAND_ONLY!=="1" || env.VERCEL_ENV!=="production" ||
   env.NEON_PROJECT_ID!=="young-wildflower-23074268" || env.DEMO_MODE!=="0" ||
   env.HLEBNO_TELEGRAM_ENABLED || !env.RECIPE_STAND_OWNER_PASSWORD || env.RECIPE_STAND_OWNER_PASSWORD.length<16) {
  fail("refusing to use an unexpected environment");
}
let direct,runtime;
try {
  direct=new URL(env.DATABASE_URL_UNPOOLED);
  runtime=new URL(env.DATABASE_URL);
} catch {fail("missing project-specific database credentials");}
const valid=(u)=>["postgres:","postgresql:"].includes(u.protocol) && u.hostname.endsWith(".neon.tech") &&
  u.pathname==="/neondb" && ["require","verify-ca","verify-full"].includes(u.searchParams.get("sslmode"));
if(!valid(direct) || !valid(runtime) || direct.hostname.includes("-pooler.") ||
    runtime.hostname.replace("-pooler.",".")!==direct.hostname) fail("unexpected test database endpoint");
const client=new pg.Client({connectionString:direct.href,connectionTimeoutMillis:12000});
try {
  await client.connect();
  const start=await client.query("SELECT count(*)::int AS tables FROM information_schema.tables WHERE table_schema = 'public' AND table_type='BASE TABLE'");
  const initial=start.rows[0].tables===0;
  if(!initial){
    const state=await client.query('SELECT id,email,role::text,"passwordHash" FROM public."User" WHERE id=$1',[ownerId]);
    if(state.rowCount!==1 || state.rows[0].email!==email || state.rows[0].role!=="OWNER" ||
       !(await bcrypt.compare(env.RECIPE_STAND_OWNER_PASSWORD,state.rows[0].passwordHash))) fail("existing database does not match the synthetic test owner");
  }
  console.log(initial?"Recipe test stand: verified empty isolated Neon project.":"Recipe test stand: existing isolated synthetic database verified.");
  if(initial){
    try {
      execFileSync(process.execPath,["node_modules/prisma/build/index.js","migrate","deploy"],{stdio:"pipe",env:{...env,DATABASE_URL:direct.href}});
    }catch {fail("Prisma migration failed");}
    await client.query("BEGIN");
    const hash=await bcrypt.hash(env.RECIPE_STAND_OWNER_PASSWORD,12);
    await client.query('INSERT INTO public."User" (id,email,name,"passwordHash",role,"updatedAt") VALUES ($1,$2,$3,$4,$5,NOW())',[ownerId,email,"Учебный собственник",hash,"OWNER"]);
    await client.query('INSERT INTO public."LegalEntity" (id,name,"updatedAt") VALUES ($1,$2,NOW())',[companyId,"ХЛЕБНО (тест Excel)"]);
    for(const row of stock)
      await client.query('INSERT INTO public."StockItem" (id,name,unit,"costKop","updatedAt") VALUES ($1,$2,$3,$4,NOW())',row);
    await client.query("COMMIT");
  }
  const check=await client.query('SELECT count(*)::int AS count FROM public."StockItem" WHERE id=ANY($1::text[])',[stock.map(s=>s[0])]);
  if(check.rows[0].count!==stock.length) fail("test ingredient fixtures incomplete");
  console.log("Recipe test stand: test owner and six ingredients verified. No cards pre-imported.");
}catch {
  await client.query("ROLLBACK").catch(()=>undefined);
  fail("database setup failed; check isolated database state");
}finally{await client.end().catch(()=>undefined);}
execFileSync(process.execPath,["node_modules/next/dist/bin/next","build"],{stdio:"inherit"});
