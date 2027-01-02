import type { NextRequest } from "next/server";
import { enforceSiteLimit, siteError, siteJson, siteOptions } from "@/server/services/site-api";
import { getSiteTelegramStatus } from "@/server/site/telegram-auth";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest) {
  try {
    await enforceSiteLimit(req, "tg-auth-status", 180, 900_000);
    const challengeId = req.nextUrl.searchParams.get("challengeId") ?? "";
    return siteJson(req, await getSiteTelegramStatus(challengeId));
  } catch (err) {
    return siteError(req, err);
  }
}
