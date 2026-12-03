/**
 * Присвоить артикулы ПРЕФИКС-0001 существующим товарам (прежний код сохраняется в «Прежний код»,
 * цифровой — ещё и в PLU для весов). Повторный запуск ничего не меняет.
 *
 *   npx tsx prisma/backfill-sku.ts
 */
import "dotenv/config";
import { db } from "../src/server/db";
import { backfillSkus } from "../src/server/services/ops/sku-backfill";

backfillSkus((s) => console.log(s))
  .then((r) => console.log(`Готово: категорий ${r.categories}, новых артикулов ${r.changed.length}`))
  .finally(() => db.$disconnect());
