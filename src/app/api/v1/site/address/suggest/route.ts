import type { NextRequest } from "next/server";
import { enforceSiteLimit, siteError, siteJson, siteOptions } from "@/server/services/site-api";
import { suggestSiteAddress } from "@/server/site/address-suggest";

export const OPTIONS = siteOptions;

export async function POST(req: NextRequest) {
  try {
    await enforceSiteLimit(req, "address-suggest", 30, 60_000);
    const body = await req.json().catch(() => ({}));
    return siteJson(req, await suggestSiteAddress(body));
  } catch (err) {
    return siteError(req, err);
  }
}
