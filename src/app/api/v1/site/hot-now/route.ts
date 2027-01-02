import type { NextRequest } from "next/server";
import { siteError, siteJson, siteOptions } from "@/server/services/site-api";
import { getSiteHotNow } from "@/server/services/site-p2";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest) {
  try {
    return siteJson(req, await getSiteHotNow());
  } catch (err) {
    return siteError(req, err);
  }
}
