import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeIssuedInvoice, manager, owner } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { loadCommissionStatementDocument } from "./documents";
import { NOW, client, pay, scene, statementId } from "./scene";

describe.skipIf(!dbTestsEnabled)("the statement document", () => {
  it("is built from the live draft, with ACE's details", async () => {
    await withRollback(async (tx) => {
      const m = await scene(tx, { startsOn: "2099-03-01" });
      const c = await client(tx);
      const inv = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-03-31" });
      await pay(tx, { customerId: c.customerId, invoiceId: inv, on: "2099-03-05", amount: 100000 });
      const loaded = await loadCommissionStatementDocument(
        tx,
        owner,
        await statementId(tx, m.id, "2099-03-01"),
        NOW,
      );
      expect(loaded).not.toBeNull();
      expect(loaded!.doc.rows).toHaveLength(1);
      expect(loaded!.doc.rows[0]).toMatchObject({ customer: c.displayName, commission: "R100.00" });
      expect(loaded!.doc.totalLabel).toBe("R100.00");
      expect(loaded!.doc.draftNote).not.toBeNull();
      expect(loaded!.doc.business.tradingName.length).toBeGreaterThan(0);
      expect(loaded!.filename).toMatch(/^commission-2099-03-.*\.pdf$/);
    });
  });

  it("is null for an unknown statement and owner only", async () => {
    await withRollback(async (tx) => {
      expect(await loadCommissionStatementDocument(tx, owner, randomUUID(), NOW)).toBeNull();
      expect(await loadCommissionStatementDocument(tx, owner, "nope", NOW)).toBeNull();
      await expect(
        loadCommissionStatementDocument(tx, manager, randomUUID(), NOW),
      ).rejects.toThrow();
    });
  });
});
