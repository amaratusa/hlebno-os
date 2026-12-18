import type { NextRequest } from "next/server";
import { logoutSiteAccount, siteError, siteJson, siteOptions } from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function POST(req: NextRequest) {
  try {
    return siteJson(req, await logoutSiteAccount(req));
  } catch (err) {
    return siteError(req, err);
  }
}
