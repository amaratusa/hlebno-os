import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import MotivationPage from "../../src/app/(app)/motivation/page";

const mocks = vi.hoisted(() => ({ ctx: vi.fn(), team: vi.fn() }));
vi.mock("@/server/auth/server-ctx", () => ({ requirePagePerm: mocks.ctx }));
vi.mock("@/server/auth/context", () => ({ can: (ctx: { permissions: Set<string> }, permission: string) => ctx.permissions.has(permission) }));
vi.mock("@/server/services/earnings", () => ({ teamEarnings: mocks.team }));
vi.mock("../../src/app/(app)/motivation/motivation-view", () => ({ MotivationView: () => "motivation-data" }));

const args = { searchParams: Promise.resolve({ month: "2026-12" }) };
const context = (ids: string[], permissions: string[]) => ({ legalEntityIds: ids, permissions: new Set(permissions), user: { id: "synthetic-owner" } });
describe("motivation on a fresh instance", () => {
  beforeAll(() => vi.stubGlobal("React", React));
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => vi.resetAllMocks());

  it("shows setup to an authorized owner without writing earnings data", async () => {
    mocks.ctx.mockResolvedValue(context([], ["earnings.manage", "settings.manage"]));
    const html = renderToStaticMarkup(await MotivationPage(args));
    expect(html).toContain("Добавьте юрлицо");
    expect(html).toContain('href="/settings/company"');
    expect(mocks.ctx).toHaveBeenCalledWith("earnings.manage");
    expect(mocks.team).not.toHaveBeenCalled();
  });

  it("does not offer company settings to anyone without that permission", async () => {
    mocks.ctx.mockResolvedValue(context([], ["earnings.manage"]));
    const html = renderToStaticMarkup(await MotivationPage(args));
    expect(html).toContain("Нет доступного юрлица");
    expect(html).not.toContain("/settings/company");
    expect(mocks.team).not.toHaveBeenCalled();
  });

  it("keeps the normal scoped data path once a company is configured", async () => {
    const ctx = context(["synthetic-company"], ["earnings.manage"]);
    mocks.ctx.mockResolvedValue(ctx);
    mocks.team.mockResolvedValue({ test: true });
    expect(renderToStaticMarkup(await MotivationPage(args))).toContain("motivation-data");
    expect(mocks.team).toHaveBeenCalledWith(ctx, "2026-12");
  });
});
