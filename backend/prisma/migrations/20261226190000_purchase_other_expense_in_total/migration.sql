-- Purchases saved before this keep their totals, which never included the other expense.
ALTER TABLE "Purchase" ADD COLUMN "otherExpenseInTotal" BOOLEAN NOT NULL DEFAULT false;
