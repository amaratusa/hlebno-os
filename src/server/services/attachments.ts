import { PUBLIC_PRODUCT_COVER, isDisplayImage } from "@/lib/catalog/product-cover";
import { assertOutlet } from "../auth/outlet-scope";
import { assertUploadsAllowed } from "../demo";
import { deleteStoredFile, readStoredFile, writeStoredFile } from "./media-storage";
import { db } from "../db";
import { audit } from "../audit";
import { assertEntity, assertPerm, type AuthCtx } from "../auth/context";
import type { Permission } from "../auth/permissions";
import { badRequest, notFound } from "../errors";
import { serialize } from "./common";

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  "application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword", "application/vnd.ms-excel", "text/csv", "text/plain",
]);

type EntityType = "project" | "budgetItem" | "supplier" | "participant" | "transaction" | "product" | "product-cover" | typeof PUBLIC_PRODUCT_COVER | "recipe" | "document" | "employee" | "purchaseOrder";
const PERMS: Record<EntityType, { view: Permission; edit: Permission }> = {
  project: { view: "opening.view", edit: "opening.edit" },
  budgetItem: { view: "opening.view", edit: "opening.edit" },
  supplier: { view: "suppliers.view", edit: "suppliers.edit" },
  participant: { view: "investments.view", edit: "investments.edit" },
  transaction: { view: "finance.view", edit: "finance.edit" },
  product: { view: "assortment.view", edit: "assortment.edit" },
  "product-cover": { view: "assortment.view", edit: "assortment.edit" },
  [PUBLIC_PRODUCT_COVER]: { view: "assortment.view", edit: "assortment.edit" },
  recipe: { view: "recipes.view", edit: "recipes.edit" },
  document: { view: "documents.view", edit: "documents.edit" },
  employee: { view: "staff.view", edit: "staff.edit" },
  purchaseOrder: { view: "purchasing.view", edit: "purchasing.edit" },
};

function isEntityType(t: string): t is EntityType {
  return Object.hasOwn(PERMS, t);
}

/** Проверить существование сущности и доступ к её юрлицу. */
async function checkEntity(ctx: AuthCtx, type: EntityType, id: string) {
  let legalEntityId: string | null = null;
  switch (type) {
    case "project": {
      const row = await db.openingProject.findUnique({ where: { id }, select: { outletId: true, legalEntityId: true } });
      if (!row) throw notFound("Объект не найден");
      await assertOutlet(ctx, row.outletId, row.legalEntityId);
      return;
    }
    case "budgetItem": {
      const row = await db.budgetItem.findUnique({ where: { id }, select: { project: { select: { outletId: true, legalEntityId: true } } } });
      if (!row) throw notFound("Объект не найден");
      await assertOutlet(ctx, row.project.outletId, row.project.legalEntityId);
      return;
    }
    case "participant": legalEntityId = (await db.participant.findUnique({ where: { id } }))?.legalEntityId ?? null; break;
    case "transaction": {
      const row = await db.transaction.findUnique({ where: { id }, select: { outletId: true, legalEntityId: true } });
      if (!row) throw notFound("Объект не найден");
      await assertOutlet(ctx, row.outletId, row.legalEntityId);
      return;
    }
    case "employee": {
      const row = await db.employee.findUnique({ where: { id }, select: { outletId: true, legalEntityId: true } });
      if (!row) throw notFound("Объект не найден");
      await assertOutlet(ctx, row.outletId, row.legalEntityId);
      return;
    }
    case "purchaseOrder": {
      const row = await db.purchaseOrder.findUnique({ where: { id }, select: { warehouse: { select: { outletId: true, legalEntityId: true } } } });
      if (!row) throw notFound("Объект не найден");
      await assertOutlet(ctx, row.warehouse.outletId, row.warehouse.legalEntityId);
      return;
    }
    case "document": {
      const d = await db.document.findUnique({ where: { id } });
      if (!d) throw notFound("Объект не найден");
      if (d.legalEntityId) assertEntity(ctx, d.legalEntityId);
      return;
    }
    case "supplier":
      if (!(await db.supplier.findUnique({ where: { id } }))) throw notFound("Объект не найден");
      return;
    case "product":
    case "product-cover":
    case PUBLIC_PRODUCT_COVER:
      if (!(await db.product.findUnique({ where: { id } }))) throw notFound("Объект не найден");
      return;
    case "recipe":
      if (!(await db.recipe.findUnique({ where: { id } }))) throw notFound("Объект не найден");
      return;
  }
  if (!legalEntityId) throw notFound("Объект не найден");
  assertEntity(ctx, legalEntityId);
}

export function safeFileName(name: string) {
  const base = name.split(/[\\/]/).pop() ?? "file";
  return base.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 150) || "file";
}

export async function upload(ctx: AuthCtx, entityType: string, entityId: string, file: File) {
  if (!isEntityType(entityType)) throw badRequest("Неизвестный тип объекта");
  assertPerm(ctx, PERMS[entityType].edit);
  assertUploadsAllowed();
  await checkEntity(ctx, entityType, entityId);
  if (file.size === 0) throw badRequest("Пустой файл");
  if (file.size > MAX_UPLOAD_BYTES) throw badRequest("Файл больше 15 МБ");
  const mime = file.type || "application/octet-stream";
  if (!ALLOWED_MIME.has(mime)) throw badRequest("Недопустимый тип файла. Разрешены PDF, изображения, документы Office, CSV");
  // Старый product-cover остаётся доступен как служебное вложение.
  // Размещение на экране покупателя требует отдельного действия.
  const storedType = entityType === "product-cover" ? "product" : entityType;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (storedType === PUBLIC_PRODUCT_COVER && !isDisplayImage(mime, bytes)) {
    throw badRequest("Для публикации выберите фотографию JPEG, PNG или WebP");
  }
  const key = await writeStoredFile("attachments", bytes, mime);
  const a = await db.attachment.create({
    data: { entityType: storedType, entityId, fileName: safeFileName(file.name), mimeType: mime, sizeBytes: file.size, storageKey: key, uploadedById: ctx.user.id },
  });
  await audit(ctx, "attachment.uploaded", entityType, entityId, { summary: a.fileName, after: a });
  return serialize(a);
}

export async function download(ctx: AuthCtx, id: string) {
  const a = await db.attachment.findUnique({ where: { id } });
  if (!a || !isEntityType(a.entityType)) throw notFound("Файл не найден");
  assertPerm(ctx, PERMS[a.entityType].view);
  await checkEntity(ctx, a.entityType, a.entityId);
  const data = await readStoredFile(a.storageKey);
  if (!data) throw notFound("Файл отсутствует в хранилище");
  return { attachment: a, data };
}

export async function remove(ctx: AuthCtx, id: string) {
  const a = await db.attachment.findUnique({ where: { id } });
  if (!a || !isEntityType(a.entityType)) throw notFound("Файл не найден");
  assertPerm(ctx, PERMS[a.entityType].edit);
  await checkEntity(ctx, a.entityType, a.entityId);
  await db.attachment.delete({ where: { id } });
  await deleteStoredFile(a.storageKey);
  await audit(ctx, "attachment.deleted", a.entityType, a.entityId, { summary: a.fileName, before: a });
  return { ok: true };
}

/** Вложения объекта (права на объект проверяет вызывающая страница/сервис). */
export async function attachmentsOf(entityType: EntityType, entityId: string) {
  const types = entityType === "product" || entityType === "product-cover" ? ["product", "product-cover"] : [entityType];
  const rows = await db.attachment.findMany({ where: { entityType: { in: types }, entityId }, orderBy: { createdAt: "desc" } });
  return rows.map((a) => ({ id: a.id, fileName: a.fileName, sizeBytes: a.sizeBytes, mimeType: a.mimeType, createdAt: a.createdAt.toISOString() }));
}
