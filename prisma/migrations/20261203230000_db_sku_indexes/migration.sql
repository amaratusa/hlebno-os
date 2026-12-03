-- Артикулы категорий (префикс + атомарный счётчик), PLU и прежний код товара, общие окна лимитов попыток,
-- индексы для частых запросов. Только добавления: новые колонки допускают NULL, старый код их не замечает.
-- AlterTable
ALTER TABLE "ProductCategory" ADD COLUMN IF NOT EXISTS "skuPrefix" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "pluCode" TEXT;
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "prevSku" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "SkuCounter" (
    "prefix" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SkuCounter_pkey" PRIMARY KEY ("prefix")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "RateLimitBucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "resetAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RateLimitBucket_resetAt_idx" ON "RateLimitBucket"("resetAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Transaction_outletId_date_idx" ON "Transaction"("outletId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Transaction_categoryId_idx" ON "Transaction"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ProductCategory_skuPrefix_key" ON "ProductCategory"("skuPrefix");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Product_categoryId_idx" ON "Product"("categoryId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Product_barcode_idx" ON "Product"("barcode");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Product_prevSku_idx" ON "Product"("prevSku");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Product_pluCode_idx" ON "Product"("pluCode");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockItem_sku_idx" ON "StockItem"("sku");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockMovement_purchaseOrderId_idx" ON "StockMovement"("purchaseOrderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockMovement_productionTaskId_idx" ON "StockMovement"("productionTaskId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Stocktake_warehouseId_date_idx" ON "Stocktake"("warehouseId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StocktakeLine_itemId_idx" ON "StocktakeLine"("itemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WriteOffActLine_itemId_idx" ON "WriteOffActLine"("itemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseOrder_supplierId_date_idx" ON "PurchaseOrder"("supplierId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseOrder_warehouseId_idx" ON "PurchaseOrder"("warehouseId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseOrderLine_orderId_idx" ON "PurchaseOrderLine"("orderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseOrderLine_itemId_idx" ON "PurchaseOrderLine"("itemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Recipe_productId_idx" ON "Recipe"("productId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RecipeIngredient_recipeId_idx" ON "RecipeIngredient"("recipeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RecipeIngredient_itemId_idx" ON "RecipeIngredient"("itemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProductionTask_warehouseId_date_idx" ON "ProductionTask"("warehouseId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProductionTask_recipeId_idx" ON "ProductionTask"("recipeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SaleLine_saleId_idx" ON "SaleLine"("saleId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SaleLine_productId_idx" ON "SaleLine"("productId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_outletId_createdAt_idx" ON "Order"("outletId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_customerId_idx" ON "Order"("customerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_createdAt_idx" ON "Order"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderLine_orderId_idx" ON "OrderLine"("orderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderLine_productId_idx" ON "OrderLine"("productId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Delivery_courierId_status_idx" ON "Delivery"("courierId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Employee_outletId_idx" ON "Employee"("outletId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Shift_employeeId_date_idx" ON "Shift"("employeeId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Shift_outletId_date_idx" ON "Shift"("outletId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkTask_assigneeId_status_idx" ON "WorkTask"("assigneeId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosShift_outletId_openedAt_idx" ON "PosShift"("outletId", "openedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosReceipt_cashierId_soldAt_idx" ON "PosReceipt"("cashierId", "soldAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosReceipt_refundOfId_idx" ON "PosReceipt"("refundOfId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosReceiptLine_receiptId_idx" ON "PosReceiptLine"("receiptId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosReceiptLine_productId_idx" ON "PosReceiptLine"("productId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PosCashOp_shiftId_idx" ON "PosCashOp"("shiftId");
