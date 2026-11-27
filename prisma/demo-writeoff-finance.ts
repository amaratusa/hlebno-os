/**
 * Демо: акты списания, настройки переноса выручки кассы, несколько закрытых смен и проводки в финансы.
 * На дни с кассовой выручкой отменяет ручные «Эквайринг за день / Наличная выручка», чтобы не было двойного учёта.
 *
 *   DEMO_DATA=1 npx tsx prisma/demo-writeoff-finance.ts
 */
import "dotenv/config";
import { db } from "../src/server/db";
import { todayMsk, parseDateOnly } from "../src/lib/dates";
import { resolvePermissions } from "../src/server/auth/permissions";
import type { AuthCtx } from "../src/server/auth/context";
import { upsertPosFinanceSettings, backfillPosFinance } from "../src/server/services/pos-finance";
import { createWriteOffAct, postWriteOffAct, cancelWriteOffAct } from "../src/server/services/ops/writeoffs";

async function ownerCtx(): Promise<AuthCtx> {
  const user = await db.user.findFirstOrThrow({ where: { role: "OWNER" }, orderBy: { createdAt: "asc" } });
  const legalEntityIds = (await db.legalEntity.findMany({ select: { id: true } })).map((e) => e.id);
  return {
    sessionId: "demo-script",
    user: { id: user.id, email: user.email, name: user.name, role: "OWNER", totpEnabled: user.totpEnabled, mustChangePassword: user.mustChangePassword },
    permissions: resolvePermissions("OWNER", []),
    legalEntityIds,
    ip: null,
    twoFactorPending: false,
  };
}

function day(offset: number) {
  const d = new Date(`${todayMsk()}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - offset);
  return d;
}
function at(offset: number, h: number, m: number) {
  return new Date(day(offset).getTime() + (h - 3) * 3_600_000 + m * 60_000);
}

async function main() {
  if (process.env.DEMO_DATA !== "1") throw new Error("Только для демо-базы: запустите с DEMO_DATA=1");
  const ctx = await ownerCtx();
  const entity = await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
  const outlet = await db.outlet.findFirstOrThrow({ where: { legalEntityId: entity.id }, orderBy: { createdAt: "asc" } });
  const wh = await db.warehouse.findFirstOrThrow({ where: { outletId: outlet.id, isArchived: false } });
  const ownerId = ctx.user.id;

  await db.financeCategory.upsert({ where: { name_kind: { name: "Выручка кассы", kind: "INCOME" } }, update: {}, create: { name: "Выручка кассы", kind: "INCOME", group: "REVENUE", isSystem: true } });
  await db.financeCategory.upsert({ where: { name_kind: { name: "Списания", kind: "EXPENSE" } }, update: {}, create: { name: "Списания", kind: "EXPENSE", group: "OTHER_EXPENSE", isSystem: true } });

  const cash = (await db.account.findFirst({ where: { legalEntityId: entity.id, type: "CASH", isArchived: false, outletId: outlet.id } }))
    ?? (await db.account.findFirst({ where: { legalEntityId: entity.id, type: "CASH", isArchived: false } }));
  const bank = await db.account.findFirst({ where: { legalEntityId: entity.id, type: "BANK", isArchived: false } });
  const safe = (await db.account.findFirst({ where: { legalEntityId: entity.id, type: "CASH", isArchived: false, id: { not: cash?.id } } }))
    ?? cash;
  if (!cash || !bank) throw new Error("Нет счетов кассы и банка — сначала загрузите демо-данные");
  await upsertPosFinanceSettings(ctx, {
    outletId: outlet.id, mode: "SHIFT", cashAccountId: cash.id, cardAccountId: bank.id, safeAccountId: safe?.id ?? null, enabled: true,
  });

  const products = await db.product.findMany({ where: { isActive: true, priceKop: { not: null } }, orderBy: { sku: "asc" }, take: 8 });
  const cashier = (await db.user.findFirst({ where: { email: "anna@demo.hlebno.local" } })) ?? (await db.user.findFirst({ where: { role: "SELLER" } })) ?? (await db.user.findFirstOrThrow({ where: { id: ownerId } }));

  const existingClosed = await db.posShift.count({ where: { outletId: outlet.id, status: "CLOSED", number: { gte: 900 } } });
  if (!existingClosed && products.length) {
    const last = await db.posShift.findFirst({ where: { outletId: outlet.id }, orderBy: { number: "desc" }, select: { number: true } });
    let number = Math.max(last?.number ?? 0, 900);
    for (let d = 10; d >= 1; d--) {
      number += 1;
      const openedAt = at(d, 8, 0);
      const closedAt = at(d, 20, 30);
      const shift = await db.posShift.create({
        data: {
          legalEntityId: entity.id, outletId: outlet.id, number, status: "CLOSED",
          openedAt, openedById: cashier.id, closedAt, closedById: cashier.id,
          openingCashKop: BigInt(8_000_00), countedCashKop: BigInt(15_000_00),
          openFiscalStatus: "DONE", closeFiscalStatus: "DONE", fiscalShiftNumber: number,
          zReport: { demo: true },
        },
      });
      const checks = 8 + (d % 3);
      let recNo = 0;
      for (let i = 0; i < checks; i++) {
        recNo += 1;
        const p = products[i % products.length]!;
        const qty = 1 + (i % 2);
        const amount = Number(p.priceKop) * qty;
        const card = i % 5 !== 0;
        const soldAt = at(d, 9 + (i % 10), (i * 7) % 60);
        const sale = await db.sale.create({
          data: {
            legalEntityId: entity.id, outletId: outlet.id, receiptNo: `POS-D${d}-${recNo}`, soldAt,
            totalKop: BigInt(amount), paymentMethod: card ? "CARD" : "CASH", source: "POS",
            lines: { create: [{ productId: p.id, name: p.name, qtyMilli: qty * 1000, amountKop: BigInt(amount), costKop: p.manualCostKop }] },
          },
        });
        await db.posReceipt.create({
          data: {
            clientId: `demo-shift-${shift.id}-${recNo}`, legalEntityId: entity.id, outletId: outlet.id, shiftId: shift.id,
            number: recNo, type: "SALE", status: "FISCALIZED", cashierId: cashier.id, saleId: sale.id, soldAt,
            subtotalKop: BigInt(amount), totalKop: BigInt(amount),
            cashKop: BigInt(card ? 0 : amount), cardKop: BigInt(card ? amount : 0),
            tenderedKop: BigInt(card ? 0 : amount), changeKop: BigInt(0),
            fiscalMode: "emulator", fiscalDocNumber: 10_000 + number * 20 + recNo, fiscalSign: "1234567890",
            fiscalAt: soldAt,
            lines: { create: [{ productId: p.id, name: p.name, qtyMilli: qty * 1000, priceKop: p.priceKop!, amountKop: BigInt(amount), unit: p.unit }] },
          },
        });
      }
    }
    console.log("Созданы закрытые демо-смены №901+ за 10 дней.");
  }

  const finished = await db.stockItem.findMany({ where: { kind: "FINISHED", isArchived: false }, take: 6 });
  if (!(await db.writeOffAct.findFirst({ where: { legalEntityId: entity.id } })) && finished.length >= 2) {
    const posted = await createWriteOffAct(ctx, {
      warehouseId: wh.id, date: todayMsk(), reason: "SPOILAGE", comment: "Подмокли на витрине (демо)",
      lines: finished.slice(0, 2).map((i, idx) => ({ itemId: i.id, qtyMilli: idx === 0 ? 2_000 : 1_000, unitCostKop: Number(i.costKop ?? 0), comment: null })),
    });
    if (!posted.warnings?.length) await postWriteOffAct(ctx, posted.id);
    else console.log("Акт порчи оставлен черновиком: не хватило остатка.");

    const draft = await createWriteOffAct(ctx, {
      warehouseId: wh.id, date: todayMsk(), reason: "STAFF_MEALS", comment: "Питание персонала, конец смены (демо)",
      lines: finished.slice(2, 4).map((i) => ({ itemId: i.id, qtyMilli: 1_000, unitCostKop: Number(i.costKop ?? 0), comment: null })),
    });
    console.log(`Акты списания: проведён №${posted.number}, черновик №${draft.number}.`);

    const cancelled = await createWriteOffAct(ctx, {
      warehouseId: wh.id, date: todayMsk(), reason: "TASTING", comment: "Дегустация (демо, затем отменён)",
      lines: [{ itemId: finished[0]!.id, qtyMilli: 1_000, unitCostKop: Number(finished[0]!.costKop ?? 0), comment: null }],
    });
    if (!cancelled.warnings?.length) {
      await postWriteOffAct(ctx, cancelled.id);
      await cancelWriteOffAct(ctx, cancelled.id, "Создан по ошибке (демо)");
    }
  }

  const bf = await backfillPosFinance(ctx, outlet.id);
  const postedDays = new Set<string>();
  const posTxs = await db.transaction.findMany({ where: { outletId: outlet.id, source: { in: ["POS_SHIFT", "POS_DAY"] }, status: "COMPLETED" }, select: { date: true } });
  for (const t of posTxs) postedDays.add(t.date.toISOString().slice(0, 10));
  if (postedDays.size) {
    const cancelled = await db.transaction.updateMany({
      where: {
        outletId: outlet.id,
        status: "COMPLETED",
        source: null,
        date: { in: [...postedDays].map((d) => parseDateOnly(d)) },
        description: { in: ["Эквайринг за день (демо)", "Наличная выручка (демо)"] },
      },
      data: { status: "CANCELLED" },
    });
    console.log(`Отменены ручные демо-поступления за дни с кассовой выручкой: ${cancelled.count}.`);
  }
  console.log("Перенос выручки:", JSON.stringify(bf.summary));
}

main().then(() => db.$disconnect()).catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
