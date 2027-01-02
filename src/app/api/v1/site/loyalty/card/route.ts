import type { NextRequest } from "next/server";
import { unauthorized } from "@/server/errors";
import {
  getSiteLoyaltyCard,
  getSiteSessionAccount,
  siteError,
  siteJson,
  siteOptions,
} from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest) {
  try {
    const acc = await getSiteSessionAccount(req);
    if (!acc) throw unauthorized("Требуется вход в аккаунт");
    return siteJson(req, await getSiteLoyaltyCard(acc));
  } catch (err) {
    return siteError(req, err);
  }
}
