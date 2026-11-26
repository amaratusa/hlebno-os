import "server-only";
import type { AuthCtx } from "@/server/auth/context";
import { can } from "@/server/auth/context";
import { customerOptions, legalEntityOptions, outletOptions, productOptions, zoneOptions } from "@/server/options";

export async function orderOpts(ctx: AuthCtx) {
  const [entities, outlets, customers, products, zones] = await Promise.all([
    legalEntityOptions(ctx), outletOptions(ctx), can(ctx, "customers.view") ? customerOptions() : Promise.resolve([]), productOptions(), zoneOptions(),
  ]);
  return { entities, outlets, customers, products, zones };
}
