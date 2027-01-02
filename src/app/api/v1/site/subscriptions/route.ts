import type { NextRequest } from "next/server";
import { unauthorized } from "@/server/errors";
import {
  enforceSiteLimit,
  getSiteSessionAccount,
  siteError,
  siteJson,
  siteOptions,
} from "@/server/services/site-api";
import { createSiteSubscription, listSiteSubscriptions } from "@/server/services/site-p2";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest) {
  try {
    const acc = await getSiteSessionAccount(req);
    if (!acc) throw unauthorized("Войдите, чтобы посмотреть подписки");
    return siteJson(req, await listSiteSubscriptions(acc.id));
  } catch (err) {
    return siteError(req, err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await enforceSiteLimit(req, "subscriptions", 20, 900_000);
    const acc = await getSiteSessionAccount(req);
    if (!acc) throw unauthorized("Войдите, чтобы оформить подписку");
    const body = await req.json().catch(() => ({}));
    return siteJson(req, await createSiteSubscription(acc, body), 201);
  } catch (err) {
    return siteError(req, err);
  }
}
