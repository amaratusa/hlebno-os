import "server-only";
import { db } from "@/server/db";
import type { AuthCtx } from "@/server/auth/context";
import { parseDateOnly, todayMsk, addDays } from "@/lib/dates";
import { primaryLegalEntityId } from "./api-auth";

export interface ChecklistTemplateItem {
  id: string;
  text: string;
  requirePhoto?: boolean;
}

export interface ChecklistRunItem {
  id: string;
  text: string;
  done: boolean;
  photoUrl?: string | null;
}

export async function ensureHaccpDefaults(legalEntityId: string) {
  const [eqCount, tplCount] = await Promise.all([
    db.haccpEquipment.count({ where: { legalEntityId } }),
    db.haccpChecklistTemplate.count({ where: { legalEntityId } }),
  ]);

  if (eqCount === 0) {
    await db.haccpEquipment.createMany({
      data: [
        { legalEntityId, name: "Холодильник №1 (сырьё и молочка)", kind: "FRIDGE", minTempC: 2, maxTempC: 6 },
        { legalEntityId, name: "Морозилка №1 (полуфабрикаты)", kind: "FREEZER", minTempC: -22, maxTempC: -18 },
        { legalEntityId, name: "Холодильная витрина (торговый зал)", kind: "SHOWCASE", minTempC: 2, maxTempC: 6 },
        { legalEntityId, name: "Расстоечный шкаф (цех)", kind: "PROOFER", minTempC: 28, maxTempC: 36 },
      ],
    });
  }

  if (tplCount === 0) {
    await db.haccpChecklistTemplate.createMany({
      data: [
        {
          legalEntityId,
          kind: "OPENING",
          title: "Открытие смены пекарни",
          items: [
            { id: "op1", text: "Проверена чистота производственных столов, печей и инвентаря", requirePhoto: true },
            { id: "op2", text: "Зафиксированы утренние температуры холодильников и витрины" },
            { id: "op3", text: "Заполнен гигиенический журнал здоровья сотрудников смены" },
            { id: "op4", text: "Проверена маркировка и сроки годности вскрытого сырья" },
            { id: "op5", text: "Витрина выложена, ценники и касса готовы к открытию", requirePhoto: true },
          ],
        },
        {
          legalEntityId,
          kind: "CLOSING",
          title: "Закрытие смены пекарни",
          items: [
            { id: "cl1", text: "Зафиксированы вечерние температуры всего холодильного оборудования" },
            { id: "cl2", text: "Списана непроданная выпечка, остатки убраны с маркировкой даты" },
            { id: "cl3", text: "Проведена санитарная обработка поверхностей, полов и кофемашины", requirePhoto: true },
            { id: "cl4", text: "Оборудование (печи, расстойка) выключено, вода и газ перекрыты" },
            { id: "cl5", text: "Закрыта кассовая смена (Z-отчёт), выручка пересчитана" },
          ],
        },
      ],
    });
  }
}

export async function getHaccpDashboard(ctx: AuthCtx, filters?: { from?: string; to?: string }) {
  const legalEntityId = primaryLegalEntityId(ctx);
  await ensureHaccpDefaults(legalEntityId);

  const to = filters?.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to) ? filters.to : todayMsk();
  const from = filters?.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from) ? filters.from : addDays(to, -14);

  const [equipment, tempLogs, healthLogs, templates, runs, employees] = await Promise.all([
    db.haccpEquipment.findMany({
      where: { legalEntityId, isActive: true },
      orderBy: { createdAt: "asc" },
    }),
    db.haccpTempLog.findMany({
      where: { legalEntityId, date: { gte: parseDateOnly(from), lte: parseDateOnly(to) } },
      include: { equipment: { select: { name: true, minTempC: true, maxTempC: true, kind: true } } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
    db.haccpHealthLog.findMany({
      where: { legalEntityId, date: { gte: parseDateOnly(from), lte: parseDateOnly(to) } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
    db.haccpChecklistTemplate.findMany({
      where: { legalEntityId, isActive: true },
      orderBy: { createdAt: "asc" },
    }),
    db.haccpChecklistRun.findMany({
      where: { legalEntityId, date: { gte: parseDateOnly(from), lte: parseDateOnly(to) } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 50,
    }),
    db.employee.findMany({
      where: { status: "ACTIVE" },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, position: true },
    }),
  ]);

  const today = todayMsk();
  const todayTemps = tempLogs.filter((t) => t.date.toISOString().slice(0, 10) === today);
  const alertsCount = tempLogs.filter((t) => t.isAlert).length;
  const todayHealthCount = healthLogs.filter((h) => h.date.toISOString().slice(0, 10) === today).length;
  const todayRunsCount = runs.filter((r) => r.date.toISOString().slice(0, 10) === today).length;

  return {
    today,
    period: { from, to },
    currentUserName: ctx.user.name,
    stats: {
      equipmentCount: equipment.length,
      todayTempsCount: todayTemps.length,
      alertsCount,
      todayHealthCount,
      todayRunsCount,
    },
    equipment: equipment.map((e) => {
      const latest = tempLogs.find((t) => t.equipmentId === e.id);
      return {
        id: e.id,
        name: e.name,
        kind: e.kind,
        minTempC: e.minTempC,
        maxTempC: e.maxTempC,
        latestTempC: latest ? latest.tempC : null,
        latestPeriod: latest ? latest.period : null,
        latestDate: latest ? latest.date.toISOString().slice(0, 10) : null,
        latestAlert: latest ? latest.isAlert : false,
      };
    }),
    tempLogs: tempLogs.map((t) => ({
      id: t.id,
      equipmentId: t.equipmentId,
      equipmentName: t.equipment.name,
      minTempC: t.equipment.minTempC,
      maxTempC: t.equipment.maxTempC,
      date: t.date.toISOString().slice(0, 10),
      period: t.period as "MORNING" | "EVENING",
      tempC: t.tempC,
      isAlert: t.isAlert,
      comment: t.comment ?? "",
      recordedByName: t.recordedByName ?? "Сотрудник",
      createdAt: t.createdAt.toISOString(),
    })),
    healthLogs: healthLogs.map((h) => ({
      id: h.id,
      employeeId: h.employeeId,
      employeeName: h.employeeName,
      date: h.date.toISOString().slice(0, 10),
      status: h.status as "ADMITTED" | "SUSPENDED",
      noSymptoms: h.noSymptoms,
      noSkinIssues: h.noSkinIssues,
      signedBy: h.signedBy,
      comment: h.comment ?? "",
    })),
    templates: templates.map((t) => ({
      id: t.id,
      kind: t.kind as "OPENING" | "CLOSING",
      title: t.title,
      items: (Array.isArray(t.items) ? t.items : []) as unknown as ChecklistTemplateItem[],
    })),
    runs: runs.map((r) => ({
      id: r.id,
      templateId: r.templateId,
      date: r.date.toISOString().slice(0, 10),
      kind: r.kind as "OPENING" | "CLOSING",
      title: r.title,
      items: (Array.isArray(r.items) ? r.items : []) as unknown as ChecklistRunItem[],
      completedCount: r.completedCount,
      totalCount: r.totalCount,
      completedAt: r.completedAt?.toISOString() ?? null,
      completedByName: r.completedByName ?? "Сотрудник",
    })),
    employees,
  };
}
