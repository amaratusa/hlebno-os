import type { NextRequest } from "next/server";
import { formatSiteUser, getSiteSessionAccount, siteError, siteJson, siteOptions } from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest) {
  try {
    const acc = await getSiteSessionAccount(req);
    return siteJson(req, { user: acc ? formatSiteUser(acc) : null });
  } catch (err) {
    return siteError(req, err);
  }
}
