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

describe("коуч: показатели и нормы управляющего", () => {
  it("оставляет в статистике только людей и смены назначенной точки", async () => {
    const { company, task } = await bakerTask();
    const first = task.outletId!;
    const second = await db.outlet.create({ data: { legalEntityId: company.id, name: "Другая точка", city: "СПб" } });
    const mgr = await userClient("OUTLET_MANAGER", { entities: [company.id] });
    await db.employee.create({ data: { legalEntityId: company.id, outletId: first, userId: mgr.user.id, fullName: "Демо управляющий", position: "Управляющий" } });
    const baker = await userClient("BAKER", { entities: [company.id] });
    const foreign = await db.employee.create({ data: { legalEntityId: company.id, outletId: second.id, userId: baker.user.id, fullName: "Другой пекарь", position: "Пекарь" } });
    const own = await db.employee.findUniqueOrThrow({ where: { userId: task.userId } });
    const extraDay = addDays(todayMsk(), -2);
    for (const employeeId of [foreign.id, own.id]) await db.shift.create({ data: {
      employeeId, outletId: second.id, date: parseDateOnly(extraDay), startTime: "08:00", endTime: "17:00", status: "DONE",
      checkInAt: new Date(`${extraDay}T08:00:00+03:00`), checkInSource: "SELF",
    } });
    const team = await mgr.c.call("GET", "/coach/team");
    expect(team.status).toBe(200);
    expect(team.data.outletScoped).toBe(true);
    const bakers = team.data.roles.find((r: { role: string }) => r.role === "BAKER");
    expect(bakers.shifts).toBe(1);
    expect(bakers.people.map((person: { id: string }) => person.id)).toEqual([task.userId]);
    expect(bakers.people[0].attendance.counted).toBe(1);
    const norms = await mgr.c.call("GET", "/coach/norms");
    expect(norms.status).toBe(200);
    expect(norms.data.roles.find((r: { role: string }) => r.role === "BAKER").shifts).toBe(1);
    const card = await mgr.c.call("GET", `/coach/users/${task.userId}`);
    expect(card.status).toBe(200);
    expect(card.data.attendance.summary.counted).toBe(1);
    expect((await mgr.c.call("GET", `/coach/users/${baker.user.id}`)).status).toBe(403);
  });
});
