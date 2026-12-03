import { db } from "../db";
import { nextSku } from "../services/ops/sku";
import { json, logSync, request } from "./http";

/**
 * iiko Cloud API (api-ru.iiko.services). Токен: POST /api/v2/access_token {appId, clientSecret, apiKey},
 * живёт 1 час. Организации: POST /api/1/organizations. Номенклатура: POST /api/1/nomenclature.
 * Продажи (OLAP-отчёты) доступны в iikoServer API, а не в iiko Cloud — до получения доступа
 * продажи загружаются импортом отчёта.
 */
const base = () => (process.env.IIKO_API_BASE ?? "https://api-ru.iiko.services").replace(/\/$/, "");
export const iikoConfigured = () => !!(process.env.IIKO_APP_ID && process.env.IIKO_CLIENT_SECRET && process.env.IIKO_API_KEY);

let cached: { token: string; until: number } | null = null;

async function token() {
  if (cached && cached.until > Date.now()) return cached.token;
  const r = await json<{ token: string }>(
    await request(`${base()}/api/v2/access_token`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ appId: process.env.IIKO_APP_ID, clientSecret: process.env.IIKO_CLIENT_SECRET, apiKey: process.env.IIKO_API_KEY }),
    }),
  );
  cached = { token: r.token, until: Date.now() + 50 * 60_000 };
  return r.token;
}

async function post<T>(path: string, body: unknown) {
  return json<T>(await request(`${base()}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}` }, body: JSON.stringify(body) }));
}

export async function iikoCheck() {
  const r = await post<{ organizations?: { id: string; name: string }[] }>("/api/1/organizations", {});
  const orgs = r.organizations ?? [];
  return { ok: true, message: `Подключено: организаций ${orgs.length}`, details: { organizations: orgs.map((o) => ({ id: o.id, name: o.name })) } };
}

/** Каталог из iiko: создаёт отсутствующие товары (по названию), цены и описания существующих не перезаписывает. */
export async function iikoSyncCatalog(organizationId: string) {
  const r = await post<{ products?: { id: string; name: string; code?: string; description?: string; weight?: number; type?: string; sizePrices?: { price?: { currentPrice?: number } }[] }[] }>(
    "/api/1/nomenclature", { organizationId },
  );
  const items = (r.products ?? []).filter((p) => !p.type || p.type.toLowerCase() === "dish" || p.type.toLowerCase() === "goods");
  const existing = new Set((await db.product.findMany({ select: { name: true } })).map((p) => p.name.toLowerCase().trim()));
  let created = 0;
  for (const p of items) {
    if (existing.has(p.name.toLowerCase().trim())) continue;
    const price = p.sizePrices?.[0]?.price?.currentPrice;
    await db.product.create({
      data: { name: p.name, sku: await nextSku(null), description: p.description ?? null, weightGrams: p.weight ? Math.round(p.weight * 1000) : null, priceKop: typeof price === "number" ? BigInt(Math.round(price * 100)) : null, isActive: true },
    });
    existing.add(p.name.toLowerCase().trim());
    created++;
  }
  await logSync("iiko", "catalog", "OK", `Номенклатура: получено ${items.length}, создано ${created}`);
  return { received: items.length, created };
}
