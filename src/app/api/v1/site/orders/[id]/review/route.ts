import type { NextRequest } from "next/server";
import {
  enforceSiteLimit,
  getSiteSessionAccount,
  siteError,
  siteJson,
  siteOptions,
  submitSiteOrderReview,
} from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    await enforceSiteLimit(req, "review", 30, 900_000);
    const { id } = await ctx.params;
    const acc = await getSiteSessionAccount(req);
    const body = await req.json().catch(() => ({}));
    const token = req.nextUrl.searchParams.get("token");
    const data = await submitSiteOrderReview(id, acc, { token }, body);
    return siteJson(req, data, 201);
  } catch (err) {
    return siteError(req, err);
  }
}
