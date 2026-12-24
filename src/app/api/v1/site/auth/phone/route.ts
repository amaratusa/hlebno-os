import type { NextRequest } from "next/server";
import { enforceSiteLimit, loginSiteByPhone, siteError, siteJson, siteOptions } from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function POST(req: NextRequest) {
  try {
    await enforceSiteLimit(req, "phone-login", 30, 900_000);
    const body = await req.json().catch(() => ({}));
    return siteJson(req, await loginSiteByPhone(body));
  } catch (err) {
    return siteError(req, err);
  }
}
