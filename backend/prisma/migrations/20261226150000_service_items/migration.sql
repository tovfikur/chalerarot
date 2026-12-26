CREATE TABLE "ServiceItem" (
    "id" TEXT NOT NULL,
    "code" TEXT,
    "name" TEXT NOT NULL,
    "effect" TEXT NOT NULL DEFAULT 'add',
    "rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "ServiceItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "InvoiceService" (
    "id" TEXT NOT NULL,
    "saleId" TEXT,
    "purchaseId" TEXT,
    "serviceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "effect" TEXT NOT NULL,
    "qty" DOUBLE PRECISION NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    CONSTRAINT "InvoiceService_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ServiceItem_code_key" ON "ServiceItem"("code");
CREATE INDEX "ServiceItem_deletedAt_idx" ON "ServiceItem"("deletedAt");
CREATE INDEX "InvoiceService_saleId_idx" ON "InvoiceService"("saleId");
CREATE INDEX "InvoiceService_purchaseId_idx" ON "InvoiceService"("purchaseId");
CREATE INDEX "InvoiceService_serviceId_idx" ON "InvoiceService"("serviceId");

ALTER TABLE "InvoiceService" ADD CONSTRAINT "InvoiceService_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InvoiceService" ADD CONSTRAINT "InvoiceService_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InvoiceService" ADD CONSTRAINT "InvoiceService_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "ServiceItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
