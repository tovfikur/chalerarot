-- CreateTable
CREATE TABLE "Employee" (
    "id" TEXT NOT NULL,
    "employeeCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "address" TEXT,
    "basicSalary" DOUBLE PRECISION NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeLoan" (
    "id" TEXT NOT NULL,
    "loanNumber" TEXT NOT NULL,
    "invoiceNumber" TEXT,
    "employeeId" TEXT NOT NULL,
    "loanDate" TEXT NOT NULL,
    "loanAmount" DOUBLE PRECISION NOT NULL,
    "monthlyInstallment" DOUBLE PRECISION NOT NULL,
    "loanDurationMonths" INTEGER,
    "disbursementAccountId" TEXT NOT NULL,
    "totalAdjusted" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "remainingBalance" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'disbursed',
    "description" TEXT,
    "movementTransactionNo" TEXT,
    "requestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeLoan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollPaymentBatch" (
    "id" TEXT NOT NULL,
    "batchNumber" TEXT NOT NULL,
    "payrollMonth" INTEGER NOT NULL,
    "payrollYear" INTEGER NOT NULL,
    "paymentDate" TEXT NOT NULL,
    "paymentAccountId" TEXT NOT NULL,
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "totalEmployees" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'completed',
    "requestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollPaymentBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payroll" (
    "id" TEXT NOT NULL,
    "payrollNumber" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "payrollMonth" INTEGER NOT NULL,
    "payrollYear" INTEGER NOT NULL,
    "basicSalary" DOUBLE PRECISION NOT NULL,
    "loanAdjustment" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "netSalary" DOUBLE PRECISION NOT NULL,
    "paymentStatus" TEXT NOT NULL DEFAULT 'pending',
    "paymentAccountId" TEXT,
    "paymentDate" TEXT,
    "paymentVoucherNo" TEXT,
    "paymentReference" TEXT,
    "batchId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payroll_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeLoanAdjustment" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeLoanId" TEXT NOT NULL,
    "payrollId" TEXT NOT NULL,
    "installmentAmount" DOUBLE PRECISION NOT NULL,
    "adjustmentDate" TEXT NOT NULL,
    "accountingReference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeLoanAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Employee_employeeCode_key" ON "Employee"("employeeCode");
CREATE INDEX "Employee_isActive_idx" ON "Employee"("isActive");
CREATE INDEX "Employee_phone_idx" ON "Employee"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeLoan_loanNumber_key" ON "EmployeeLoan"("loanNumber");
CREATE UNIQUE INDEX "EmployeeLoan_invoiceNumber_key" ON "EmployeeLoan"("invoiceNumber");
CREATE UNIQUE INDEX "EmployeeLoan_requestId_key" ON "EmployeeLoan"("requestId");
CREATE INDEX "EmployeeLoan_employeeId_status_idx" ON "EmployeeLoan"("employeeId", "status");
CREATE INDEX "EmployeeLoan_loanDate_idx" ON "EmployeeLoan"("loanDate");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollPaymentBatch_batchNumber_key" ON "PayrollPaymentBatch"("batchNumber");
CREATE UNIQUE INDEX "PayrollPaymentBatch_requestId_key" ON "PayrollPaymentBatch"("requestId");
CREATE INDEX "PayrollPaymentBatch_payrollYear_payrollMonth_idx" ON "PayrollPaymentBatch"("payrollYear", "payrollMonth");

-- CreateIndex
CREATE UNIQUE INDEX "Payroll_payrollNumber_key" ON "Payroll"("payrollNumber");
CREATE UNIQUE INDEX "Payroll_paymentVoucherNo_key" ON "Payroll"("paymentVoucherNo");
CREATE UNIQUE INDEX "Payroll_employeeId_payrollMonth_payrollYear_key" ON "Payroll"("employeeId", "payrollMonth", "payrollYear");
CREATE INDEX "Payroll_payrollYear_payrollMonth_paymentStatus_idx" ON "Payroll"("payrollYear", "payrollMonth", "paymentStatus");

-- CreateIndex
CREATE INDEX "EmployeeLoanAdjustment_employeeId_idx" ON "EmployeeLoanAdjustment"("employeeId");
CREATE INDEX "EmployeeLoanAdjustment_employeeLoanId_idx" ON "EmployeeLoanAdjustment"("employeeLoanId");
CREATE INDEX "EmployeeLoanAdjustment_payrollId_idx" ON "EmployeeLoanAdjustment"("payrollId");

-- AddForeignKey
ALTER TABLE "EmployeeLoan" ADD CONSTRAINT "EmployeeLoan_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeLoan" ADD CONSTRAINT "EmployeeLoan_disbursementAccountId_fkey" FOREIGN KEY ("disbursementAccountId") REFERENCES "MoneyAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollPaymentBatch" ADD CONSTRAINT "PayrollPaymentBatch_paymentAccountId_fkey" FOREIGN KEY ("paymentAccountId") REFERENCES "MoneyAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payroll" ADD CONSTRAINT "Payroll_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payroll" ADD CONSTRAINT "Payroll_paymentAccountId_fkey" FOREIGN KEY ("paymentAccountId") REFERENCES "MoneyAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payroll" ADD CONSTRAINT "Payroll_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PayrollPaymentBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeLoanAdjustment" ADD CONSTRAINT "EmployeeLoanAdjustment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeLoanAdjustment" ADD CONSTRAINT "EmployeeLoanAdjustment_employeeLoanId_fkey" FOREIGN KEY ("employeeLoanId") REFERENCES "EmployeeLoan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeLoanAdjustment" ADD CONSTRAINT "EmployeeLoanAdjustment_payrollId_fkey" FOREIGN KEY ("payrollId") REFERENCES "Payroll"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
