import type { NextRequest } from "next/server";
import { enforceSiteLimit, registerSiteAccount, siteError, siteJson, siteOptions } from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function POST(req: NextRequest) {
  try {
    await enforceSiteLimit(req, "register", 20, 900_000);
    const body = await req.json().catch(() => ({}));
    return siteJson(req, await registerSiteAccount(body), 201);
  } catch (err) {
    return siteError(req, err);
  }
}
