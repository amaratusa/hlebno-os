import type { NextRequest } from "next/server";
import { enforceSiteLimit, loginSiteAccount, siteError, siteJson, siteOptions } from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function POST(req: NextRequest) {
  try {
    await enforceSiteLimit(req, "login", 25, 900_000);
    const body = await req.json().catch(() => ({}));
    return siteJson(req, await loginSiteAccount(body));
  } catch (err) {
    return siteError(req, err);
  }
}
