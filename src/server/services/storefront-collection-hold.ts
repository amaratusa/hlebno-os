// Release HOLD: no real buyer-PI collection or sync until the approved Russian data
// path and lawful consent wording have been verified. An environment flag cannot
// unlock production in this revision. Only isolated localhost smoke tests may run.
export function permitsSyntheticStorefront(origin: string, env = process.env) {
  if (env.STOREFRONT_SYNTHETIC_ONLY !== "1") return false;
  try {
    const site=new URL(origin), db=new URL(env.DATABASE_URL??"");
    return site.protocol==="https:" && site.hostname.endsWith(".example.test") &&
      ["postgresql:","postgres:"].includes(db.protocol) && db.hostname==="127.0.0.1" &&
      db.pathname==="/storefront_accounts_test";
  }catch{return false;}
}
