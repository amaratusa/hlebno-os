import type { RoleCode } from "@/lib/labels";
import type { AuthCtx } from "./context";
import { PRIVILEGED_ROLES } from "./permissions";
import { AppError } from "../errors";

export const PENDING_MS = 5 * 60_000;
export const STEP_UP_MS = 5 * 60_000;

// Enable after checking owner enrollment and recovery on an isolated environment.
export const factorRequired = (role: RoleCode) => process.env.PRIVILEGED_2FA_REQUIRED === "1" && PRIVILEGED_ROLES.includes(role);

export function assertFreshFactor(ctx: AuthCtx) {
  if (!factorRequired(ctx.user.role)) return;
  const age = ctx.stepUpAt ? Date.now() - ctx.stepUpAt.getTime() : Infinity;
  if (ctx.viaPin || ctx.twoFactorPending || age < 0 || age >= STEP_UP_MS) {
    throw new AppError(403, "Подтвердите действие новым кодом в профиле → Безопасность; затем повторите.", "step_up_required");
  }
}
