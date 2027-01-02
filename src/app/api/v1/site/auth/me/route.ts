import type { NextRequest } from "next/server";
import {
  formatSiteUserFull,
  getSiteSessionAccount,
  siteError,
  siteJson,
  siteOptions,
  updateSiteAccountName,
} from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest) {
  try {
    const acc = await getSiteSessionAccount(req);
    return siteJson(req, { user: acc ? await formatSiteUserFull(acc) : null });
  } catch (err) {
    return siteError(req, err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    return siteJson(req, await updateSiteAccountName(req, body));
  } catch (err) {
    return siteError(req, err);
  }
}
