import { describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { settleRoleTasks } from "@/server/services/role-coach";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";
import { userClient } from "../support/api";

async function bakerTask() {
  const company = await db.legalEntity.create({ data: { name: "Демо начислений коуча" } });
  const point = await db.outlet.create({ data: { legalEntityId: company.id, name: "Тестовая точка бонусов", city: "СПб" } });
  const { user } = await userClient("BAKER", { entities: [company.id] });
  const employee = await db.employee.create({ data: { legalEntityId: company.id, outletId: point.id, userId: user.id, fullName: "Тестовый пекарь", position: "Пекарь" } });
  const day = addDays(todayMsk(), -1);
  const date = parseDateOnly(day);
  await db.shift.create({ data: {
    employeeId: employee.id, outletId: point.id, date, startTime: "08:00", endTime: "17:00", status: "DONE",
    checkInAt: new Date(`${day}T08:00:00+03:00`), checkInSource: "SELF",
  } });
  const task = await db.roleCoachTask.create({ data: {
    legalEntityId: company.id, outletId: point.id, userId: user.id, role: "BAKER", date,
    metric: "baker.on_time", title: "Тестовый приход по графику", target: 100, rewardKop: BigInt(5000),
  } });
  return { company, task };
}

describe("коуч: надёжное начисление за задачу", () => {
  it("ошибка начисления откатывает статус, повтор выплачивает ровно один раз", async () => {
    const { company, task } = await bakerTask();
    // Локальная тестовая БД: воспроизводим отключение записи бонусов без внешних эффектов.
    await db.$executeRaw`ALTER TABLE "EarningEntry" ADD CONSTRAINT "test_reject_coach_earning" CHECK ("sourceType" IS DISTINCT FROM 'role-task') NOT VALID`;
    try {
      await expect(settleRoleTasks(company.id)).rejects.toThrow();
      expect((await db.roleCoachTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("ACTIVE");
      expect(await db.earningEntry.count({ where: { sourceId: task.id } })).toBe(0);
    } finally {
      await db.$executeRaw`ALTER TABLE "EarningEntry" DROP CONSTRAINT "test_reject_coach_earning"`;
    }
    await Promise.all([settleRoleTasks(company.id), settleRoleTasks(company.id)]);
    expect((await db.roleCoachTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("ACHIEVED");
    const rows = await db.earningEntry.findMany({ where: { sourceId: task.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].amountKop).toBe(BigInt(5000));
  });
});
