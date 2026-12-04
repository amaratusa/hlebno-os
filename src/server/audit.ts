import { db } from "./db";
import type { AuthCtx } from "./auth/context";

const SECRET_KEYS = new Set(["passwordhash", "totpsecret", "tokenhash", "password", "pospinhash", "codehash", "authorization", "cookie", "secret", "accesstoken", "refreshtoken", "apikey", "encryptedsecrets"]);

/** Подготовить снимок для журнала: BigInt → строка, секреты вырезаются. */
export function snapshot(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  return JSON.parse(
    JSON.stringify(value, (k, v) => {
      if (SECRET_KEYS.has(k.toLowerCase())) return "[скрыто]";
      if (typeof v === "bigint") return v.toString();
      return v;
    }),
  );
}

export async function audit(
  ctx: Pick<AuthCtx, "user" | "ip"> | null,
  action: string,
  entityType: string,
  entityId: string | null,
  data: { summary?: string; before?: unknown; after?: unknown } = {},
  client: Pick<typeof db, "auditLog"> = db,
) {
  await client.auditLog.create({
    data: {
      userId: ctx?.user.id ?? null,
      ip: ctx?.ip ?? null,
      action,
      entityType,
      entityId,
      summary: data.summary,
      before: snapshot(data.before) as never,
      after: snapshot(data.after) as never,
    },
  });
}
