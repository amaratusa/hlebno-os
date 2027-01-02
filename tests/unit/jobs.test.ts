import { describe, it, expect } from "vitest";
import {
  formatMskInterview,
  jobExperienceLabel,
  jobScheduleLabel,
  jobSourceLabel,
  jobStartWhenLabel,
  jobStatusLabel,
  jobVacancyLabel,
  normalizeRuPhone,
  sanitizeJobSource,
  tomorrowMskAt,
} from "@/lib/jobs";
import { ROLE_PERMISSIONS, resolvePermissions } from "@/server/auth/permissions";

describe("jobs bot helpers", () => {
  it("normalizes Russian phone numbers", () => {
    expect(normalizeRuPhone("+7 (999) 123-45-67")).toBe("+7 (999) 123-45-67");
    expect(normalizeRuPhone("89991234567")).toBe("+7 (999) 123-45-67");
    expect(normalizeRuPhone("9991234567")).toBe("+7 (999) 123-45-67");
    expect(normalizeRuPhone("12345")).toBeNull();
    expect(normalizeRuPhone("")).toBeNull();
  });

  it("sanitizes deep link source payloads", () => {
    expect(sanitizeJobSource("job_s1")).toBe("job_s1");
    expect(sanitizeJobSource("job_v4-qr")).toBe("job_v4-qr");
    expect(sanitizeJobSource("  job_s2!! ")).toBe("job_s2");
    expect(sanitizeJobSource("")).toBeNull();
  });

  it("maps labels in Russian", () => {
    expect(jobVacancyLabel("BARISTA_CASHIER")).toBe("Бариста-кассир");
    expect(jobVacancyLabel("BAKER")).toBe("Пекарь / помощник пекаря");
    expect(jobExperienceLabel("NONE")).toBe("Без опыта");
    expect(jobScheduleLabel("TWO_TWO_MORNING")).toBe("2/2 утро");
    expect(jobStartWhenLabel("NOW")).toBe("Сразу");
    expect(jobStatusLabel("INTERNSHIP")).toBe("Вышел на стажировку");
    expect(jobSourceLabel("job_s1")).toContain("job_s1");
  });

  it("computes tomorrow 11:00 and 15:00 MSK accurately", () => {
    const fixedNow = new Date("2026-12-31T08:00:00.000Z"); // 11:00 MSK on Dec 31
    const d11 = tomorrowMskAt(11, fixedNow);
    const d15 = tomorrowMskAt(15, fixedNow);
    expect(d11.toISOString()).toBe("2027-01-01T08:00:00.000Z");
    expect(d15.toISOString()).toBe("2027-01-01T12:00:00.000Z");
    expect(formatMskInterview(d11)).toContain("11:00");
    expect(formatMskInterview(d15)).toContain("15:00");
  });

  it("grants candidates permissions only to OWNER, CEO, and OUTLET_MANAGER", () => {
    expect(ROLE_PERMISSIONS.OWNER).toContain("candidates.view");
    expect(ROLE_PERMISSIONS.OWNER).toContain("candidates.edit");
    expect(ROLE_PERMISSIONS.CEO).toContain("candidates.view");
    expect(ROLE_PERMISSIONS.CEO).toContain("candidates.edit");
    expect(ROLE_PERMISSIONS.OUTLET_MANAGER).toContain("candidates.view");
    expect(ROLE_PERMISSIONS.OUTLET_MANAGER).toContain("candidates.edit");

    for (const role of ["ADMIN", "FINANCE_MANAGER", "ACCOUNTANT", "TECHNOLOGIST", "BAKER", "STOREKEEPER", "SELLER", "COURIER"] as const) {
      const perms = resolvePermissions(role, []);
      expect(perms.has("candidates.view")).toBe(false);
      expect(perms.has("candidates.edit")).toBe(false);
    }
  });
});
