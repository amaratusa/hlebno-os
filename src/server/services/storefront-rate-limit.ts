import { createHash } from "node:crypto";
import { db } from "../db";
import { AppError } from "../errors";

let nextSweep=0;
export async function hitStorefrontLimit(key: string, limit: number, windowMs: number, now=Date.now()) {
  const hash=createHash("sha256").update(key).digest("hex");
  const at=new Date(now), reset=new Date(now+windowMs);
  try {
    const rows=await db.$queryRaw<{count:number;resetAt:Date}[]>`
      INSERT INTO "StorefrontRateLimitBucket" ("key","count","resetAt") VALUES (${hash},1,${reset})
      ON CONFLICT ("key") DO UPDATE SET
        "count"=CASE WHEN "StorefrontRateLimitBucket"."resetAt"<=${at} THEN 1 ELSE "StorefrontRateLimitBucket"."count"+1 END,
        "resetAt"=CASE WHEN "StorefrontRateLimitBucket"."resetAt"<=${at} THEN ${reset} ELSE "StorefrontRateLimitBucket"."resetAt" END
      RETURNING "count","resetAt"`;
    const row=rows[0];
    if(!row||!Number.isSafeInteger(row.count)||row.count<1||!(row.resetAt.getTime()>now))throw new Error("Invalid limiter state");
    if(now>=nextSweep){
      nextSweep=now+60_000;
      try{await db.$executeRaw`DELETE FROM "StorefrontRateLimitBucket" WHERE "key" IN
        (SELECT "key" FROM "StorefrontRateLimitBucket" WHERE "resetAt"<${at} ORDER BY "resetAt" LIMIT 1000)`;}
      catch { console.warn("[storefront] Expired buyer counters not purged"); }
    }
    return row.count>limit;
  }catch{
    throw new AppError(503,"Не удалось выполнить проверку безопасности. Попробуйте позже.");
  }
}
