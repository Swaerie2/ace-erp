import { describe, expect, it } from "vitest";
import { isWaitingReportDuplicate } from "./report-payment";

// Shaped like the real errors Prisma 7 (adapter-pg) throws (see invoices/store.test.ts).
const prismaUnique = (index: string, table = "payment_reports") => ({
  name: "PrismaClientKnownRequestError",
  code: "P2002",
  meta: {
    driverAdapterError: {
      name: "DriverAdapterError",
      cause: {
        originalCode: "23505",
        originalMessage: `duplicate key value violates unique constraint "${index}"`,
        kind: "UniqueConstraintViolation",
        constraint: { index },
        table,
      },
    },
    modelName: "PaymentReport",
  },
  message: `Unique constraint failed on the constraint: \`${index}\``,
});

describe("isWaitingReportDuplicate", () => {
  it("is true only for the one-waiting-report index", () => {
    expect(isWaitingReportDuplicate(prismaUnique("payment_reports_one_waiting_per_invoice"))).toBe(
      true,
    );
    expect(isWaitingReportDuplicate(prismaUnique("payment_reports_pkey"))).toBe(false);
    expect(
      isWaitingReportDuplicate(prismaUnique("invoices_monthly_once_per_month", "invoices")),
    ).toBe(false);
    expect(
      isWaitingReportDuplicate({
        code: "23505",
        constraint: "payment_reports_one_waiting_per_invoice",
      }),
    ).toBe(true);
    expect(isWaitingReportDuplicate({ code: "P2002", meta: { target: ["invoiceId"] } })).toBe(true);
    expect(isWaitingReportDuplicate({ code: "P2002", meta: { target: ["id"] } })).toBe(false);
  });

  it("is false for other errors, even ones that mention the index", () => {
    expect(
      isWaitingReportDuplicate({
        code: "P2003",
        message: "payment_reports_one_waiting_per_invoice",
      }),
    ).toBe(false);
    expect(isWaitingReportDuplicate(new Error("permission denied for table payment_reports"))).toBe(
      false,
    );
    expect(isWaitingReportDuplicate(null)).toBe(false);
  });
});
