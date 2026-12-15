import { describe, expect, it } from "vitest";
import { getCustomer, listCustomerActivity } from "../customers/customers";
import { auditFor, makeBillingCustomer, manager, owner } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { getBroughtBy, setBroughtBy } from "./brought-by";
import { COMMISSION_MESSAGES as C } from "./labels";
import { makeManagerUser } from "./test-helpers";

describe.skipIf(!dbTestsEnabled)("brought in by", () => {
  it("is empty (the owner) by default, can be set to a manager and back", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      const c = await makeBillingCustomer(tx);
      expect(await getBroughtBy(tx, owner, c.customerId)).toBeNull();
      await setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: m.id });
      expect(await getBroughtBy(tx, owner, c.customerId)).toBe(m.id);
      await setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: null });
      expect(await getBroughtBy(tx, owner, c.customerId)).toBeNull();
    });
  });

  it("logs a change under commission_link and not on the customer's own activity", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      const c = await makeBillingCustomer(tx);
      await setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: m.id });
      const lines = await auditFor(tx, "commission_link", c.customerId);
      expect(lines.filter((l) => l.action === "commission.brought_by_changed")).toHaveLength(1);
      const activity = await listCustomerActivity(tx, manager, c.customerId);
      expect(JSON.stringify(activity)).not.toContain("brought_by");
      expect(JSON.stringify(activity)).not.toContain(m.id);
    });
  });

  it("writes and logs nothing when the value is unchanged", async () => {
    await withRollback(async (tx) => {
      const c = await makeBillingCustomer(tx);
      await setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: null });
      expect(await auditFor(tx, "commission_link", c.customerId)).toHaveLength(0);
    });
  });

  it("only accepts an active manager, and knows its customers", async () => {
    await withRollback(async (tx) => {
      const boss = await makeManagerUser(tx, "OWNER");
      const c = await makeBillingCustomer(tx);
      await expect(
        setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: boss.id }),
      ).rejects.toThrow(C.notManager);
      await expect(
        setBroughtBy(tx, owner, {
          customerId: "11111111-1111-4111-8111-111111111111",
          staffUserId: null,
        }),
      ).rejects.toThrow(C.customerNotFound);
      await expect(getBroughtBy(tx, owner, "11111111-1111-4111-8111-111111111111")).rejects.toThrow(
        C.customerNotFound,
      );
    });
  });

  it("is owner only", async () => {
    await withRollback(async (tx) => {
      const c = await makeBillingCustomer(tx);
      await expect(getBroughtBy(tx, manager, c.customerId)).rejects.toThrow();
      await expect(
        setBroughtBy(tx, manager, { customerId: c.customerId, staffUserId: null }),
      ).rejects.toThrow();
    });
  });

  it("never reaches the manager through getCustomer", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      const c = await makeBillingCustomer(tx);
      await setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: m.id });
      const seen = await getCustomer(tx, manager, c.customerId);
      expect(seen).not.toBeNull();
      expect("broughtById" in seen!).toBe(false);
    });
  });
});
