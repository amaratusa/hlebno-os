import type { NextRequest } from "next/server";
import { enforceSiteLimit, siteError, siteJson, siteOptions } from "@/server/services/site-api";
import { getSiteAddressConfig } from "@/server/site/address-suggest";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest) {
  try {
    await enforceSiteLimit(req, "address-config", 60, 60_000);
    return siteJson(req, await getSiteAddressConfig());
  } catch (err) {
    return siteError(req, err);
  }
}
