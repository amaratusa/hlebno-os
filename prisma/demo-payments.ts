/**
 * Демо-данные: на точках включён эмулятор банка (карта через «терминал» и СБП с QR).
 * Деньги не двигаются, настоящих данных банка здесь нет. Только для демо-базы (DEMO_DATA=1).
 * Повторный запуск безопасен: существующие настройки не перезаписываются.
 *
 *   DEMO_DATA=1 npx tsx prisma/demo-payments.ts
 */
import "dotenv/config";
import { db } from "../src/server/db";

async function main() {
  if (process.env.DEMO_DATA !== "1") throw new Error("Только для демо-базы: запустите с DEMO_DATA=1");
  const outlets = await db.outlet.findMany({ select: { id: true, name: true } });
  for (const o of outlets) {
    const has = await db.outletPaymentConfig.findUnique({ where: { outletId: o.id } });
    if (has) { console.log(`= ${o.name}: настройки уже есть`); continue; }
    await db.outletPaymentConfig.create({
      data: { outletId: o.id, cardProvider: "emulator", sbpProvider: "emulator", allowManualCard: true, cardTimeoutSec: 90, sbpTimeoutSec: 300, config: { emulator: { cardDelaySec: "2", sbpAutoPaySec: "0" } } },
    });
    console.log(`+ ${o.name}: эмулятор карты и СБП`);
  }
}

main().then(() => db.$disconnect()).catch((e) => { console.error(e); process.exit(1); });
