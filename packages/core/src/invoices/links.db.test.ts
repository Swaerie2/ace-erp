import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import {
  INVOICE_LINK_MESSAGES,
  createInvoiceLink,
  getInvoiceLinkStatus,
  revokeInvoiceLinks,
} from "./links";
import { INVOICE_MESSAGES } from "./store";
import {
  auditFor,
  crew,
  makeBillingCustomer,
  makeIssuedInvoice,
  manager,
  owner,
} from "./test-helpers";
import { INVOICE_LINK_DAYS, MAX_ACTIVE_INVOICE_LINKS } from "./whatsapp";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];

// Staff functions run as the normal database login. Invoices are written directly (no quote issuing).

const sha = (token: string) => createHash("sha256").update(token).digest("hex");
const DAY_MS = 24 * 60 * 60 * 1000;
const BASE = new Date("2099-03-01T08:00:00.000Z");
const at = (seconds: number) => new Date(BASE.getTime() + seconds * 1000);

async function issuedFor(tx: Tx, billTo?: string) {
  const c = await makeBillingCustomer(tx);
  const invoiceId = await makeIssuedInvoice(tx, {
    customerId: c.customerId,
    ...(billTo ? { billToCustomerId: billTo } : {}),
    dueDate: "2099-04-30",
  });
  return { ...c, invoiceId };
}

/** A link row written directly (made-up hash), for setting up states the functions would not make. */
async function rawLink(
  tx: Tx,
  invoiceId: string,
  opts: { createdAt: Date; expiresAt?: Date; revokedAt?: Date | null },
): Promise<string> {
  const row = await tx.invoiceLink.create({
    data: {
      invoiceId,
      tokenHash: sha(randomUUID()),
      createdById: manager.id,
      createdAt: opts.createdAt,
      expiresAt: opts.expiresAt ?? new Date(opts.createdAt.getTime() + INVOICE_LINK_DAYS * DAY_MS),
      revokedAt: opts.revokedAt ?? null,
    },
    select: { id: true },
  });
  return row.id;
}

async function activeIds(tx: Tx, invoiceId: string, now: Date): Promise<string[]> {
  const rows = await tx.invoiceLink.findMany({
    where: { invoiceId, revokedAt: null, expiresAt: { gt: now } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

describe.skipIf(!dbTestsEnabled)("staff invoice links", () => {
  it("returns a token once, stores only its hash, and never writes the token to any column or audit line", async () => {
    await withRollback(async (tx) => {
      const { invoiceId } = await issuedFor(tx);
      const { token, expiresAt } = await createInvoiceLink(tx, manager, invoiceId, BASE);
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(expiresAt.getTime()).toBe(BASE.getTime() + INVOICE_LINK_DAYS * DAY_MS);

      const rows = await tx.invoiceLink.findMany({ where: { invoiceId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        tokenHash: sha(token),
        createdById: manager.id,
        revokedAt: null,
        firstViewedAt: null,
        lastViewedAt: null,
      });
      expect(rows[0]?.createdAt.getTime()).toBe(BASE.getTime());
      expect(rows[0]?.expiresAt.getTime()).toBe(expiresAt.getTime());
      // The plaintext token is in no column of the row.
      expect(JSON.stringify(rows)).not.toContain(token);

      const audit = await auditFor(tx, "invoice", invoiceId);
      expect(audit).toEqual([
        { action: "invoice.link_created", after: { invoiceId }, actorId: manager.id },
      ]);
      expect(JSON.stringify(audit)).not.toContain(token);
      // And in no audit line anywhere (every column as text).
      const anywhere = await tx.$queryRaw<{ n: bigint }[]>`
        select count(*) as n from audit_log a where a::text like ${`%${token}%`}`;
      expect(Number(anywhere[0]?.n)).toBe(0);
      const inLinks = await tx.$queryRaw<{ n: bigint }[]>`
        select count(*) as n from invoice_links l where l::text like ${`%${token}%`}`;
      expect(Number(inLinks[0]?.n)).toBe(0);
    });
  });

  it("each call makes a new link; an earlier link keeps working", async () => {
    await withRollback(async (tx) => {
      const { invoiceId } = await issuedFor(tx);
      const a = await createInvoiceLink(tx, manager, invoiceId, at(0));
      const b = await createInvoiceLink(tx, owner, invoiceId, at(1));
      expect(a.token).not.toBe(b.token);
      expect(await activeIds(tx, invoiceId, at(2))).toHaveLength(2);
    });
  });

  it("keeps at most 10 active links: the 11th revokes the oldest, the 12th the next oldest", async () => {
    await withRollback(async (tx) => {
      const { invoiceId } = await issuedFor(tx);
      // Expired and revoked links do not count towards the limit and are left alone.
      const expired = await rawLink(tx, invoiceId, {
        createdAt: at(-90 * 24 * 3600),
        expiresAt: at(-1),
      });
      const revoked = await rawLink(tx, invoiceId, { createdAt: at(-10), revokedAt: at(-5) });
      for (let i = 0; i < MAX_ACTIVE_INVOICE_LINKS; i++) {
        await createInvoiceLink(tx, manager, invoiceId, at(i));
      }
      const ten = await activeIds(tx, invoiceId, at(10));
      expect(ten).toHaveLength(10);
      expect((await auditFor(tx, "invoice", invoiceId)).map((a) => a.action)).not.toContain(
        "invoice.links_revoked",
      );

      await createInvoiceLink(tx, manager, invoiceId, at(10));
      const afterEleven = await activeIds(tx, invoiceId, at(11));
      expect(afterEleven).toHaveLength(10);
      expect(afterEleven.slice(0, 9)).toEqual(ten.slice(1));
      expect(afterEleven).not.toContain(ten[0]);
      const oldest = await tx.invoiceLink.findUniqueOrThrow({ where: { id: ten[0] ?? "" } });
      expect(oldest.revokedAt?.getTime()).toBe(at(10).getTime());

      await createInvoiceLink(tx, manager, invoiceId, at(11));
      const afterTwelve = await activeIds(tx, invoiceId, at(12));
      expect(afterTwelve).toHaveLength(10);
      expect(afterTwelve.slice(0, 8)).toEqual(ten.slice(2));

      const revokedAudit = (await auditFor(tx, "invoice", invoiceId)).filter(
        (a) => a.action === "invoice.links_revoked",
      );
      expect(revokedAudit).toEqual([
        { action: "invoice.links_revoked", after: { count: 1 }, actorId: manager.id },
        { action: "invoice.links_revoked", after: { count: 1 }, actorId: manager.id },
      ]);
      // The expired and the already revoked link were not touched.
      const untouched = await tx.invoiceLink.findMany({
        where: { id: { in: [expired, revoked] } },
        orderBy: { createdAt: "asc" },
        select: { revokedAt: true },
      });
      expect(untouched.map((r) => r.revokedAt?.getTime() ?? null)).toEqual([
        null,
        at(-5).getTime(),
      ]);
    });
  });

  it("with more than 10 active already, revokes enough of the oldest that 10 remain including the new one", async () => {
    await withRollback(async (tx) => {
      const { invoiceId } = await issuedFor(tx);
      const made: string[] = [];
      for (let i = 0; i < 12; i++) made.push(await rawLink(tx, invoiceId, { createdAt: at(i) }));
      await createInvoiceLink(tx, manager, invoiceId, at(20));
      const active = await activeIds(tx, invoiceId, at(21));
      expect(active).toHaveLength(10);
      expect(active.slice(0, 9)).toEqual(made.slice(3));
      const audit = (await auditFor(tx, "invoice", invoiceId)).filter(
        (a) => a.action === "invoice.links_revoked",
      );
      expect(audit.map((a) => a.after)).toEqual([{ count: 3 }]);
    });
  });

  it("refuses a draft and a void invoice with the same sentence, and an unknown invoice", async () => {
    await withRollback(async (tx) => {
      const c = await makeBillingCustomer(tx);
      const draft = await tx.invoice.create({
        data: {
          customerId: c.customerId,
          billToCustomerId: c.customerId,
          kind: "ONCE_OFF",
          lines: {
            create: [{ sortOrder: 1, kind: "ONCE_OFF", description: "ZZ draft", amountCents: 100 }],
          },
        },
        select: { id: true },
      });
      await expect(createInvoiceLink(tx, manager, draft.id)).rejects.toThrow(
        INVOICE_LINK_MESSAGES.notIssued,
      );
      expect(INVOICE_LINK_MESSAGES.notIssued).toBe(
        "A link can only be made for an issued invoice.",
      );
      const voided = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: "2099-04-30",
      });
      await tx.invoice.update({
        where: { id: voided },
        data: { status: "VOID", voidedAt: new Date(), voidReason: "ZZ void" },
        select: { id: true },
      });
      await expect(createInvoiceLink(tx, manager, voided)).rejects.toThrow(
        INVOICE_LINK_MESSAGES.notIssued,
      );
      await expect(createInvoiceLink(tx, manager, randomUUID())).rejects.toThrow(
        INVOICE_MESSAGES.notFound,
      );
      await expect(createInvoiceLink(tx, manager, "not-a-uuid")).rejects.toThrow(
        INVOICE_MESSAGES.notFound,
      );
      expect(await tx.invoiceLink.count({ where: { invoiceId: { in: [draft.id, voided] } } })).toBe(
        0,
      );
    });
  });

  it("refuses when the bill-to customer is archived or anonymised", async () => {
    await withRollback(async (tx) => {
      const archived = await issuedFor(tx);
      await tx.customer.update({
        where: { id: archived.customerId },
        data: { status: "ARCHIVED", archivedAt: new Date() },
        select: { id: true },
      });
      await expect(createInvoiceLink(tx, manager, archived.invoiceId)).rejects.toThrow(
        INVOICE_LINK_MESSAGES.billToInactive,
      );

      const gone = await issuedFor(tx);
      await tx.customer.update({
        where: { id: gone.customerId },
        data: { anonymisedAt: new Date(), status: "ARCHIVED", archivedAt: new Date() },
        select: { id: true },
      });
      await expect(createInvoiceLink(tx, manager, gone.invoiceId)).rejects.toThrow(
        INVOICE_LINK_MESSAGES.billToInactive,
      );

      // An archived agency that the complex's invoice is billed to: refused too.
      const agency = await makeBillingCustomer(tx, { status: "ARCHIVED" });
      const complex = await issuedFor(tx, agency.customerId);
      await expect(createInvoiceLink(tx, manager, complex.invoiceId)).rejects.toThrow(
        INVOICE_LINK_MESSAGES.billToInactive,
      );
      expect(
        await tx.invoiceLink.count({
          where: {
            invoiceId: { in: [archived.invoiceId, gone.invoiceId, complex.invoiceId] },
          },
        }),
      ).toBe(0);
    });
  });

  it("refuses an anonymised work customer even when the agency it is billed to is active", async () => {
    await withRollback(async (tx) => {
      const agency = await makeBillingCustomer(tx);
      const complex = await issuedFor(tx, agency.customerId);
      // Marked anonymised directly (the real anonymise also deletes the rows; this checks the refusal itself).
      await tx.customer.update({
        where: { id: complex.customerId },
        data: { anonymisedAt: new Date() },
        select: { id: true },
      });
      await expect(createInvoiceLink(tx, manager, complex.invoiceId)).rejects.toThrow(
        INVOICE_LINK_MESSAGES.customerAnonymised,
      );
      expect(INVOICE_LINK_MESSAGES.customerAnonymised).toBe(
        "This customer has been anonymised, so no link can be made.",
      );
      expect(await tx.invoiceLink.count({ where: { invoiceId: complex.invoiceId } })).toBe(0);
    });
  });

  it("works for a complex billed to its agency", async () => {
    await withRollback(async (tx) => {
      const agency = await makeBillingCustomer(tx);
      const complex = await issuedFor(tx, agency.customerId);
      const { token } = await createInvoiceLink(tx, manager, complex.invoiceId);
      expect(await tx.invoiceLink.count({ where: { tokenHash: sha(token) } })).toBe(1);
    });
  });

  it("refuses crew on every staff link function before touching anything", async () => {
    await withRollback(async (tx) => {
      const { invoiceId } = await issuedFor(tx);
      await expect(createInvoiceLink(tx, crew, invoiceId)).rejects.toThrow(ForbiddenError);
      await expect(revokeInvoiceLinks(tx, crew, invoiceId)).rejects.toThrow(ForbiddenError);
      await expect(getInvoiceLinkStatus(tx, crew, invoiceId)).rejects.toThrow(ForbiddenError);
      expect(await tx.invoiceLink.count({ where: { invoiceId } })).toBe(0);
    });
  });

  it("revokes every active link with one audit line holding the count, and writes nothing when there are none", async () => {
    await withRollback(async (tx) => {
      const { invoiceId } = await issuedFor(tx);
      expect(await revokeInvoiceLinks(tx, manager, invoiceId)).toEqual({ revoked: 0 });
      expect(await auditFor(tx, "invoice", invoiceId)).toEqual([]);

      await createInvoiceLink(tx, manager, invoiceId, at(0));
      await createInvoiceLink(tx, manager, invoiceId, at(1));
      await rawLink(tx, invoiceId, { createdAt: at(-100), expiresAt: at(-1) });
      expect(await revokeInvoiceLinks(tx, owner, invoiceId, at(5))).toEqual({ revoked: 2 });
      expect(await activeIds(tx, invoiceId, at(5))).toEqual([]);
      const lines = (await auditFor(tx, "invoice", invoiceId)).filter(
        (a) => a.action === "invoice.links_revoked",
      );
      expect(lines).toEqual([
        { action: "invoice.links_revoked", after: { count: 2 }, actorId: owner.id },
      ]);

      expect(await revokeInvoiceLinks(tx, owner, invoiceId, at(6))).toEqual({ revoked: 0 });
      expect(
        (await auditFor(tx, "invoice", invoiceId)).filter(
          (a) => a.action === "invoice.links_revoked",
        ),
      ).toHaveLength(1);
      await expect(revokeInvoiceLinks(tx, owner, randomUUID())).rejects.toThrow(
        INVOICE_MESSAGES.notFound,
      );
    });
  });

  it("takes the customer and invoice locks before it counts the active links", async () => {
    await withRollback(async (tx) => {
      const { invoiceId } = await issuedFor(tx);
      const calls: string[] = [];
      // Records the order of the lock queries (the customers' row update, the invoice row lock) and the link
      // count, then passes every call straight through.
      const wrap = (fn: unknown, self: object, label: string) => {
        return (...args: unknown[]) => {
          calls.push(label);
          return (fn as (...a: unknown[]) => unknown).apply(self, args);
        };
      };
      const spy = new Proxy(tx, {
        get(target, prop, receiver) {
          const value = Reflect.get(target, prop, receiver);
          if (prop === "$queryRaw") return wrap(value, target, "lock");
          if (prop === "customer" || prop === "invoiceLink") {
            return new Proxy(value as object, {
              get(inner, innerProp, innerReceiver) {
                const fn = Reflect.get(inner, innerProp, innerReceiver);
                if (prop === "customer" && innerProp === "updateMany")
                  return wrap(fn, inner, "lock");
                if (prop === "invoiceLink" && innerProp === "count")
                  return wrap(fn, inner, "count");
                return fn;
              },
            });
          }
          return value;
        },
      }) as typeof tx;
      // No active link: nothing is written, but the locks were still taken first (a link made at the same
      // moment by another request cannot be missed).
      expect(await revokeInvoiceLinks(spy, manager, invoiceId)).toEqual({ revoked: 0 });
      expect(calls.indexOf("count")).toBeGreaterThan(calls.lastIndexOf("lock"));
      expect(calls.filter((c) => c === "lock").length).toBeGreaterThanOrEqual(2);
      expect(await auditFor(tx, "invoice", invoiceId)).toEqual([]);
    });
  });

  it("cancels the links of a voided invoice (voiding does not revoke them)", async () => {
    await withRollback(async (tx) => {
      const { invoiceId } = await issuedFor(tx);
      await createInvoiceLink(tx, manager, invoiceId, at(0));
      await tx.invoice.update({
        where: { id: invoiceId },
        data: { status: "VOID", voidedAt: new Date(), voidReason: "ZZ void" },
        select: { id: true },
      });
      expect(await getInvoiceLinkStatus(tx, manager, invoiceId, at(5))).toMatchObject({
        active: 1,
      });
      expect(await revokeInvoiceLinks(tx, manager, invoiceId, at(5))).toEqual({ revoked: 1 });
      expect(await activeIds(tx, invoiceId, at(5))).toEqual([]);
    });
  });

  it("reports the link status for the staff page", async () => {
    await withRollback(async (tx) => {
      const { invoiceId } = await issuedFor(tx);
      expect(await getInvoiceLinkStatus(tx, manager, invoiceId, at(0))).toEqual({
        active: 0,
        lastCreatedAt: null,
        firstViewedAt: null,
        lastViewedAt: null,
      });
      const first = await rawLink(tx, invoiceId, { createdAt: at(0) });
      await tx.invoiceLink.update({
        where: { id: first },
        data: { firstViewedAt: at(100), lastViewedAt: at(300) },
        select: { id: true },
      });
      const second = await rawLink(tx, invoiceId, { createdAt: at(200), revokedAt: at(250) });
      await tx.invoiceLink.update({
        where: { id: second },
        data: { firstViewedAt: at(210), lastViewedAt: at(220) },
        select: { id: true },
      });
      await rawLink(tx, invoiceId, { createdAt: at(-100), expiresAt: at(-1) });
      expect(await getInvoiceLinkStatus(tx, manager, invoiceId, at(400))).toEqual({
        active: 1,
        lastCreatedAt: at(200),
        firstViewedAt: at(100),
        lastViewedAt: at(300),
      });
      await expect(getInvoiceLinkStatus(tx, manager, randomUUID())).rejects.toThrow(
        INVOICE_MESSAGES.notFound,
      );
    });
  });
});
