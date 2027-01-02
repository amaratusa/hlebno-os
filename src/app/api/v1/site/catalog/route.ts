import type { NextRequest } from "next/server";
import { getSiteCatalog, siteError, siteJson, siteOptions } from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest) {
  try {
    const qaTime = req.nextUrl.searchParams.get("qaTime") ?? req.headers.get("x-qa-time");
    return siteJson(req, await getSiteCatalog(qaTime));
  } catch (err) {
    return siteError(req, err);
  }
}
