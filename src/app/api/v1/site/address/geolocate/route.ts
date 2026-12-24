import type { NextRequest } from "next/server";
import { enforceSiteLimit, siteError, siteJson, siteOptions } from "@/server/services/site-api";
import { geolocateSiteAddress } from "@/server/site/address-suggest";

export const OPTIONS = siteOptions;

export async function POST(req: NextRequest) {
  try {
    await enforceSiteLimit(req, "address-geolocate", 30, 60_000);
    const body = await req.json().catch(() => ({}));
    return siteJson(req, await geolocateSiteAddress(body));
  } catch (err) {
    return siteError(req, err);
  }
}
