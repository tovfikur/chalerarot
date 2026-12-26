CREATE TABLE "SalaryChange" (
  "id" TEXT NOT NULL,
  "seq" SERIAL NOT NULL,
  "employeeId" TEXT NOT NULL,
  "effectivePeriod" INTEGER NOT NULL,
  "previousSalary" DOUBLE PRECISION NOT NULL,
  "newSalary" DOUBLE PRECISION NOT NULL CHECK ("newSalary" > 0),
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalaryChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SalaryChange_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "SalaryChange_employeeId_seq_idx" ON "SalaryChange"("employeeId", "seq");
