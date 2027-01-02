import type { NextRequest } from "next/server";
import { unauthorized } from "@/server/errors";
import {
  enforceSiteLimit,
  getSiteSessionAccount,
  siteError,
  siteJson,
  siteOptions,
} from "@/server/services/site-api";
import { updateSiteSubscription } from "@/server/services/site-p2";

export const OPTIONS = siteOptions;

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    await enforceSiteLimit(req, "subscriptions_patch", 30, 900_000);
    const acc = await getSiteSessionAccount(req);
    if (!acc) throw unauthorized("Войдите, чтобы управлять подпиской");
    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    return siteJson(req, await updateSiteSubscription(acc.id, id, body));
  } catch (err) {
    return siteError(req, err);
  }
}
