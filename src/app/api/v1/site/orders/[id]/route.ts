import type { NextRequest } from "next/server";
import {
  getSiteOrderById,
  getSiteSessionAccount,
  siteError,
  siteJson,
  siteOptions,
} from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const acc = await getSiteSessionAccount(req);
    const sp = req.nextUrl.searchParams;
    const data = await getSiteOrderById(id, acc, {
      token: sp.get("token"),
      phone: sp.get("phone"),
    });
    return siteJson(req, data);
  } catch (err) {
    return siteError(req, err);
  }
}
