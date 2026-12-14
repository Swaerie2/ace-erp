import { describe, expect, it } from "vitest";
import { DomainError, type Actor } from "./access";
import { anonymiseCustomer } from "./privacy";
import type { Store } from "./store";

const owner: Actor = { id: "owner-1", role: "OWNER" };
const ID = "11111111-1111-4111-8111-111111111111";
const PROPERTY = "22222222-2222-4222-8222-222222222222";
const VISIT = "33333333-3333-4333-8333-333333333333";
const PHOTO = "44444444-4444-4444-8444-444444444444";

type Where = Record<string, unknown>;
type Data = Record<string, unknown>;

/** A recording stand-in for the database. Only what anonymiseCustomer touches. */
function fakeStore(
  opts: {
    scrubCount?: number;
    failOn?: string;
    managedCount?: number;
    contacts?: { id: string; email: string }[];
  } = {},
) {
  const calls: { op: string; where?: Where; data?: Data }[] = [];
  const record = (op: string) => async (args?: { where?: Where; data?: Data }) => {
    calls.push({
      op,
      ...(args?.where ? { where: args.where } : {}),
      ...(args?.data ? { data: args.data } : {}),
    });
    if (opts.failOn === op) throw new Error(`boom in ${op}`);
    if (op === "customer.updateMany") {
      const isScrub = args?.data && "anonymisedAt" in args.data;
      return { count: isScrub ? (opts.scrubCount ?? 1) : 1 };
    }
    return { count: 2 };
  };
  const store = {
    customer: {
      findUnique: async () => ({ id: ID, number: 7, anonymisedAt: null, archivedAt: null }),
      updateMany: record("customer.updateMany"),
      update: record("customer.update"),
      count: async () => opts.managedCount ?? 0,
    },
    contact: {
      updateMany: record("contact.updateMany"),
      findMany: async () => opts.contacts ?? [],
      count: async () => 0,
    },
    property: {
      updateMany: record("property.updateMany"),
      findMany: async (args: { where?: Where }) => {
        calls.push({ op: "property.findMany", ...(args.where ? { where: args.where } : {}) });
        return [{ id: PROPERTY }];
      },
    },
    quote: { updateMany: record("quote.updateMany") },
    invoice: {
      deleteMany: record("invoice.deleteMany"),
      updateMany: record("invoice.updateMany"),
    },
    invoiceLine: {
      deleteMany: record("invoiceLine.deleteMany"),
      updateMany: record("invoiceLine.updateMany"),
    },
    payment: { updateMany: record("payment.updateMany") },
    paymentReport: { updateMany: record("paymentReport.updateMany") },
    invoiceLink: { deleteMany: record("invoiceLink.deleteMany") },
    portalSession: { deleteMany: record("portalSession.deleteMany") },
    portalCode: { deleteMany: record("portalCode.deleteMany") },
    auditLog: { create: record("auditLog.create") },
    propertyUnit: { updateMany: record("propertyUnit.updateMany") },
    round: { updateMany: record("round.updateMany") },
    roundItem: { updateMany: record("roundItem.updateMany") },
    routeMove: { updateMany: record("routeMove.updateMany") },
    visit: { deleteMany: record("visit.deleteMany"), updateMany: record("visit.updateMany") },
    visitItem: { updateMany: record("visitItem.updateMany") },
    visitPhoto: {
      findMany: async () => [{ id: PHOTO, visitId: VISIT }],
      deleteMany: record("visitPhoto.deleteMany"),
    },
    visitUnitNote: { deleteMany: record("visitUnitNote.deleteMany") },
    visitSignOff: {
      findMany: async () => [{ visitId: VISIT }],
      deleteMany: record("visitSignOff.deleteMany"),
    },
    visitCorrection: { deleteMany: record("visitCorrection.deleteMany") },
    reportLink: { deleteMany: record("reportLink.deleteMany") },
    storageDeletion: { createMany: record("storageDeletion.createMany") },
    travelTime: { deleteMany: record("travelTime.deleteMany") },
    walkOverride: { deleteMany: record("walkOverride.deleteMany") },
    $executeRaw: async (strings: TemplateStringsArray) => {
      calls.push({ op: `$executeRaw:${strings.join("?").replace(/\s+/g, " ").trim()}` });
      return 1;
    },
  } as unknown as Store;
  return { store, calls };
}

describe("anonymiseCustomer write order", () => {
  it("scrubs contacts, properties and quotes first, and the customer row (with anonymisedAt) last", async () => {
    const { store, calls } = fakeStore();
    await anonymiseCustomer(store, owner, ID, "C-0007");

    const ops = calls.map((c) => c.op);
    const scrubIndex = calls.findIndex((c) => c.data && "anonymisedAt" in c.data);
    expect(ops[scrubIndex]).toBe("customer.updateMany");
    // indexOf is -1 for a missing call, which would pass "less than" below: check each one ran.
    expect(ops).toContain("contact.updateMany");
    expect(ops).toContain("property.updateMany");
    expect(ops).toContain("quote.updateMany");
    expect(ops.indexOf("contact.updateMany")).toBeLessThan(scrubIndex);
    expect(ops.indexOf("property.updateMany")).toBeLessThan(scrubIndex);
    expect(ops.indexOf("quote.updateMany")).toBeLessThan(scrubIndex);
    // Saved travel times and walk overrides go too, before the customer row is marked.
    expect(ops).toContain("travelTime.deleteMany");
    expect(ops).toContain("walkOverride.deleteMany");
    expect(ops.indexOf("travelTime.deleteMany")).toBeLessThan(scrubIndex);
    expect(ops.indexOf("walkOverride.deleteMany")).toBeLessThan(scrubIndex);
    // Nothing writes to the customer after the scrub except the audit line.
    expect(ops.slice(scrubIndex + 1)).toEqual(["auditLog.create"]);
    // The final update is conditional, so a second run cannot slip through.
    expect(calls[scrubIndex]?.where).toEqual({ id: ID, anonymisedAt: null });
    // It never uses a plain customer.update, which could not carry that condition.
    expect(ops).not.toContain("customer.update");
  });

  it("throws if the conditional customer update matches no row, and writes no audit line", async () => {
    const { store, calls } = fakeStore({ scrubCount: 0 });
    await expect(anonymiseCustomer(store, owner, ID, "C-0007")).rejects.toThrow(
      new DomainError("This customer is already anonymised."),
    );
    expect(calls.some((c) => c.op === "auditLog.create")).toBe(false);
  });

  it("a failure part-way leaves the customer un-marked, so the call can be retried", async () => {
    const failing = fakeStore({ failOn: "property.updateMany" });
    await expect(anonymiseCustomer(failing.store, owner, ID, "C-0007")).rejects.toThrow("boom");
    expect(failing.calls.some((c) => c.data && "anonymisedAt" in c.data)).toBe(false);

    const retry = fakeStore();
    await anonymiseCustomer(retry.store, owner, ID, "C-0007");
    expect(retry.calls.some((c) => c.data && "anonymisedAt" in c.data)).toBe(true);
  });

  it("refuses an agency that still manages complexes before writing anything", async () => {
    const { store, calls } = fakeStore({ managedCount: 2 });
    await expect(anonymiseCustomer(store, owner, ID, "C-0007")).rejects.toThrow(
      "This customer still manages complexes.",
    );
    expect(calls.map((c) => c.op)).toEqual([]);
  });

  it("ends the contacts' portal sign-ins before the customer row is marked", async () => {
    const { store, calls } = fakeStore({
      contacts: [{ id: "c1", email: "zz.person@example.com" }],
    });
    await anonymiseCustomer(store, owner, ID, "C-0007");
    const ops = calls.map((c) => c.op);
    const scrubIndex = calls.findIndex((c) => c.data && "anonymisedAt" in c.data);
    expect(ops).toContain("portalSession.deleteMany");
    expect(ops).toContain("portalCode.deleteMany");
    expect(ops.indexOf("portalSession.deleteMany")).toBeLessThan(scrubIndex);
    expect(calls.find((c) => c.op === "portalSession.deleteMany")?.where).toEqual({
      email: "zz.person@example.com",
    });
  });

  it("deletes drafts and scrubs invoices, payments and reports before the customer row is marked", async () => {
    const { store, calls } = fakeStore();
    await anonymiseCustomer(store, owner, ID, "C-0007");
    const ops = calls.map((c) => c.op);
    const scrubIndex = calls.findIndex((c) => c.data && "anonymisedAt" in c.data);
    for (const op of [
      "invoiceLine.deleteMany",
      "invoice.deleteMany",
      "invoiceLine.updateMany",
      "invoice.updateMany",
      "payment.updateMany",
      "paymentReport.updateMany",
    ]) {
      expect(ops, op).toContain(op);
      expect(ops.lastIndexOf(op), op).toBeLessThan(scrubIndex);
    }
    // Draft lines go before their drafts (the foreign key would refuse the other way round).
    expect(ops.indexOf("invoiceLine.deleteMany")).toBeLessThan(ops.indexOf("invoice.deleteMany"));
    const invoiceScrub = calls.find((c) => c.op === "invoice.updateMany");
    expect(invoiceScrub?.data).toEqual({
      recipientName: null,
      recipientAddress: null,
      voidReason: null,
    });
    expect(calls.find((c) => c.op === "payment.updateMany")?.data).toEqual({
      reference: null,
      note: null,
      voidReason: null,
    });
    expect(calls.find((c) => c.op === "paymentReport.updateMany")?.data).toEqual({
      reference: null,
    });
    // Private invoice links of invoices billed to or for the customer are deleted, before any invoice is
    // deleted (the link's foreign key restricts) and before the customer row is marked.
    expect(ops).toContain("invoiceLink.deleteMany");
    expect(ops.indexOf("invoiceLink.deleteMany")).toBeLessThan(ops.indexOf("invoice.deleteMany"));
    expect(ops.indexOf("invoiceLink.deleteMany")).toBeLessThan(scrubIndex);
    expect(calls.find((c) => c.op === "invoiceLink.deleteMany")?.where).toEqual({
      invoice: { OR: [{ customerId: ID }, { billToCustomerId: ID }] },
    });
    // One line-wording update per line kind.
    expect(ops.filter((op) => op === "invoiceLine.updateMany")).toHaveLength(5);
  });

  it("scrubs the job records after the customer lock and before the contacts, properties and customer row", async () => {
    const { store, calls } = fakeStore();
    await anonymiseCustomer(store, owner, ID, "C-0007");
    const ops = calls.map((c) => c.op);
    const lockIndex = calls.findIndex(
      (c) => c.op === "customer.updateMany" && c.data && "updatedAt" in c.data,
    );
    const scrubIndex = calls.findIndex((c) => c.data && "anonymisedAt" in c.data);
    const jobOps = [
      "round.updateMany",
      "roundItem.updateMany",
      "routeMove.updateMany",
      "visit.deleteMany",
      "reportLink.deleteMany",
      "visitCorrection.deleteMany",
      "visitSignOff.deleteMany",
      "visitUnitNote.deleteMany",
      "visitPhoto.deleteMany",
      "storageDeletion.createMany",
      "visit.updateMany",
      "visitItem.updateMany",
      "propertyUnit.updateMany",
    ];
    for (const op of jobOps) {
      expect(ops, op).toContain(op);
      expect(ops.indexOf(op), op).toBeGreaterThan(lockIndex);
      expect(ops.lastIndexOf(op), op).toBeLessThan(ops.indexOf("contact.updateMany"));
      expect(ops.lastIndexOf(op), op).toBeLessThan(ops.indexOf("property.updateMany"));
      expect(ops.lastIndexOf(op), op).toBeLessThan(scrubIndex);
    }
    // Lock order: the property lock, then the rounds, then the visits (in id order), then the photo rows,
    // then their storage keys.
    const raw = (fragment: string) => ops.findIndex((op) => op.includes(fragment));
    const propertyLock = raw("hashtextextended(?, 6)");
    const visitLock = raw("for update");
    const keyLock = raw("hashtextextended(k, 7)");
    expect(propertyLock).toBeGreaterThan(lockIndex);
    expect(propertyLock).toBeLessThan(ops.indexOf("round.updateMany"));
    expect(ops.lastIndexOf("round.updateMany")).toBeLessThan(visitLock);
    expect(visitLock).toBeLessThan(ops.indexOf("visit.deleteMany"));
    expect(ops.indexOf("visitPhoto.deleteMany")).toBeLessThan(keyLock);
    expect(keyLock).toBeLessThan(ops.indexOf("storageDeletion.createMany"));
    // The visits whose photos or signatures go are marked, unless they were already, before they go.
    const marked = calls.find(
      (c) => c.op === "visit.updateMany" && c.data && "mediaRemovedAt" in c.data,
    );
    expect(marked?.where).toEqual({ id: { in: [VISIT] }, mediaRemovedAt: null });
    expect(ops.indexOf("visit.updateMany")).toBeLessThan(ops.indexOf("visitSignOff.deleteMany"));
    // Photo files are queued, both sizes, never deleted here.
    expect(calls.find((c) => c.op === "storageDeletion.createMany")).toBeDefined();
    // Only unstarted future visits are deleted.
    expect(calls.find((c) => c.op === "visit.deleteMany")?.where).toMatchObject({
      propertyId: { in: [PROPERTY] },
      status: { in: ["PLANNED", "SKIPPED"] },
      arrivedAt: null,
    });
  });
});
