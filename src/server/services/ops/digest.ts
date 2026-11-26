import type { AuthCtx } from "../../auth/context";
import { dailyDigestText } from "./insights";

export async function dailyDigest(ctx: AuthCtx) {
  return dailyDigestText(ctx);
}
