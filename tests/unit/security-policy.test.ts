import { describe, expect, it } from "vitest";
import { assertNewOverrides, assertUserDelegation } from "../../src/server/auth/delegation";
import { resolvePermissions } from "../../src/server/auth/permissions";
import type { AuthCtx } from "../../src/server/auth/context";

function ctx(role: AuthCtx["user"]["role"]): AuthCtx {
  return {
    sessionId: "test-session", ip: null, twoFactorPending: false,
    legalEntityIds: ["company"],
    user: { id: "operator", email: "operator@example.invalid", name: "Operator", role, totpEnabled: true, mustChangePassword: false },
    permissions: resolvePermissions(role, []),
  };
}
const seller = { role: "SELLER" as const, permissions: [], memberships: [{ legalEntityId: "company" }] };
describe("business delegation policy", () => {
  it("allows an administrator to onboard a seller in the company", () => {
    expect(() => assertUserDelegation(ctx("ADMIN"), seller)).not.toThrow();
  });
  it("preserves ordinary role assignments for the business", () => {
    expect(() => assertNewOverrides(ctx("ADMIN"), seller, { ...seller, role: "BAKER" })).not.toThrow();
  });
  it("allows the owner to administer a privileged employee account", () => {
    expect(() => assertUserDelegation(ctx("OWNER"), { ...seller, role: "FINANCE_MANAGER" })).not.toThrow();
  });
});
