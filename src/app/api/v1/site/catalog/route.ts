import type { NextRequest } from "next/server";
import { getSiteCatalog, siteError, siteJson, siteOptions } from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest) {
  try {
    return siteJson(req, await getSiteCatalog());
  } catch (err) {
    return siteError(req, err);
  }
}
