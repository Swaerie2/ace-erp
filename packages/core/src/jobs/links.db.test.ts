import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { makeBillingCustomer } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import {
  MAX_ACTIVE_REPORT_LINKS,
  REPORT_LINK_DAYS,
  REPORT_LINK_MESSAGES,
  createReportLink,
  getReportLinkStatus,
  reportWhatsAppContacts,
  revokeReportLinks,
} from "./links";
import { JOB_MESSAGES } from "./store";
import { crew, makeJobProperty, makeTeam, makeVisit, manager, owner, tag } from "./test-helpers";

// Made-up data only, inside a transaction that is always rolled back.

type Tx = Prisma.TransactionClient;

const DAY_MS = 86_400_000;
const sha = (token: string) => createHash("sha256").update(token).digest("hex");

async function completedVisit(tx: Tx, opts: { status?: "COMPLETED" | "IN_PROGRESS" } = {}) {
  const team = await makeTeam(tx);
  const { customerId, propertyId } = await makeJobProperty(tx);
  const visitId = await makeVisit(tx, {
    propertyId,
    teamId: team,
    date: "2099-06-15",
    status: opts.status ?? "COMPLETED",
  });
  return { customerId, propertyId, visitId };
}

const linksOf = (tx: Tx, visitId: string) =>
  tx.reportLink.findMany({ where: { visitId }, orderBy: { createdAt: "asc" } });

describe.skipIf(!dbTestsEnabled)("report links, staff side", () => {
  it("makes a 90 day link, stores only its hash, and audits ids only", async () => {
    await withRollback(async (tx) => {
      const { visitId } = await completedVisit(tx);
      const now = new Date();
      const { token, expiresAt } = await createReportLink(tx, manager, visitId, now);
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(expiresAt.getTime()).toBe(now.getTime() + REPORT_LINK_DAYS * DAY_MS);
      const rows = await linksOf(tx, visitId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        tokenHash: sha(token),
        createdById: manager.id,
        revokedAt: null,
        expiresAt,
      });
      const audit = await tx.auditLog.findMany({ where: { entityId: visitId } });
      expect(audit.map((a) => a.action)).toEqual(["visit.report_link_created"]);
      expect(JSON.stringify(audit)).not.toContain(token);
      expect(JSON.stringify(audit)).not.toContain(sha(token));
    });
  });

  it("keeps at most the cap of active links, revoking the oldest", async () => {
    await withRollback(async (tx) => {
      const { visitId } = await completedVisit(tx);
      const start = Date.now();
      for (let i = 0; i < MAX_ACTIVE_REPORT_LINKS + 2; i += 1) {
        await createReportLink(tx, manager, visitId, new Date(start + i * 1000));
      }
      const later = new Date(start + 60_000);
      const rows = await linksOf(tx, visitId);
      expect(rows).toHaveLength(MAX_ACTIVE_REPORT_LINKS + 2);
      expect(rows.filter((r) => r.revokedAt === null)).toHaveLength(MAX_ACTIVE_REPORT_LINKS);
      expect(rows.slice(0, 2).every((r) => r.revokedAt !== null)).toBe(true);
      const status = await getReportLinkStatus(tx, owner, visitId, later);
      expect(status.active).toBe(MAX_ACTIVE_REPORT_LINKS);
      expect(status.lastCreatedAt?.getTime()).toBe(start + (MAX_ACTIVE_REPORT_LINKS + 1) * 1000);
      const revoked = await tx.auditLog.findMany({
        where: { entityId: visitId, action: "visit.report_links_revoked" },
      });
      expect(revoked.map((a) => a.after)).toEqual([{ count: 1 }, { count: 1 }]);
    });
  });

  it("revokes every active link once, and reports the views in the status", async () => {
    await withRollback(async (tx) => {
      const { visitId } = await completedVisit(tx);
      const now = new Date();
      const a = await createReportLink(tx, manager, visitId, now);
      await createReportLink(tx, manager, visitId, now);
      const seen = new Date(now.getTime() + 5000);
      await tx.reportLink.update({
        where: { tokenHash: sha(a.token) },
        data: { firstViewedAt: now, lastViewedAt: seen },
        select: { id: true },
      });
      // An expired link is not active and is not revoked again.
      await tx.reportLink.create({
        data: {
          visitId,
          tokenHash: sha(`expired-${tag()}`),
          createdAt: new Date(now.getTime() - 2 * DAY_MS),
          expiresAt: new Date(now.getTime() - DAY_MS),
        },
        select: { id: true },
      });

      const before = await getReportLinkStatus(tx, manager, visitId, now);
      expect(before).toMatchObject({ active: 2, firstViewedAt: now, lastViewedAt: seen });

      expect(await revokeReportLinks(tx, manager, visitId, now)).toEqual({ revoked: 2 });
      expect(await revokeReportLinks(tx, manager, visitId, now)).toEqual({ revoked: 0 });
      expect((await getReportLinkStatus(tx, manager, visitId, now)).active).toBe(0);
      const expired = await tx.reportLink.findMany({
        where: { visitId, expiresAt: { lt: now } },
        select: { revokedAt: true },
      });
      expect(expired).toEqual([{ revokedAt: null }]);
      const audit = await tx.auditLog.findMany({
        where: { entityId: visitId, action: "visit.report_links_revoked" },
      });
      expect(audit.map((x) => x.after)).toEqual([{ count: 2 }]);
    });
  });

  it("refuses a job that is not completed, and an archived or anonymised customer", async () => {
    await withRollback(async (tx) => {
      const open = await completedVisit(tx, { status: "IN_PROGRESS" });
      await expect(createReportLink(tx, manager, open.visitId)).rejects.toThrow(
        REPORT_LINK_MESSAGES.notCompleted,
      );

      const archived = await completedVisit(tx);
      await tx.customer.update({
        where: { id: archived.customerId },
        data: { status: "ARCHIVED", archivedAt: new Date() },
        select: { id: true },
      });
      await expect(createReportLink(tx, manager, archived.visitId)).rejects.toThrow(
        REPORT_LINK_MESSAGES.customerInactive,
      );

      const anonymised = await completedVisit(tx);
      await tx.customer.update({
        where: { id: anonymised.customerId },
        data: { anonymisedAt: new Date() },
        select: { id: true },
      });
      await expect(createReportLink(tx, manager, anonymised.visitId)).rejects.toThrow(
        REPORT_LINK_MESSAGES.customerInactive,
      );
      for (const id of [open.visitId, archived.visitId, anonymised.visitId]) {
        expect(await tx.reportLink.count({ where: { visitId: id } })).toBe(0);
      }
    });
  });

  it("is for owners and managers only, and refuses unknown or malformed ids", async () => {
    await withRollback(async (tx) => {
      const { visitId } = await completedVisit(tx);
      await expect(createReportLink(tx, crew, visitId)).rejects.toThrow(ForbiddenError);
      await expect(revokeReportLinks(tx, crew, visitId)).rejects.toThrow(ForbiddenError);
      await expect(getReportLinkStatus(tx, crew, visitId)).rejects.toThrow(ForbiddenError);
      await expect(reportWhatsAppContacts(tx, crew, visitId)).rejects.toThrow(ForbiddenError);
      const unknown = "00000000-0000-4000-8000-000000000000";
      for (const id of [unknown, "not-an-id"]) {
        await expect(createReportLink(tx, manager, id)).rejects.toThrow(JOB_MESSAGES.visitNotFound);
        await expect(revokeReportLinks(tx, manager, id)).rejects.toThrow(
          JOB_MESSAGES.visitNotFound,
        );
        await expect(getReportLinkStatus(tx, manager, id)).rejects.toThrow(
          JOB_MESSAGES.visitNotFound,
        );
        await expect(reportWhatsAppContacts(tx, manager, id)).rejects.toThrow(
          JOB_MESSAGES.visitNotFound,
        );
      }
      expect(await tx.reportLink.count({ where: { visitId } })).toBe(0);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("report WhatsApp contacts", () => {
  it("lists contacts with a phone of the property's customer, then its managing agency, only", async () => {
    await withRollback(async (tx) => {
      const agency = await makeBillingCustomer(tx, { name: `ZZ E2E Agency ${tag()}` });
      const other = await makeBillingCustomer(tx);
      const { customerId, propertyId } = await makeJobProperty(tx, { isComplex: true });
      await tx.customer.update({
        where: { id: customerId },
        data: { managedById: agency.customerId },
        select: { id: true },
      });
      const team = await makeTeam(tx);
      const visitId = await makeVisit(tx, {
        propertyId,
        teamId: team,
        date: "2099-06-15",
        status: "COMPLETED",
      });
      const contact = (cid: string, name: string, phone: string | null, whatsappOk = false) =>
        tx.contact
          .create({ data: { customerId: cid, name, phone, whatsappOk }, select: { id: true } })
          .then((c) => c.id);
      const mobile = await contact(customerId, "ZZ E2E Bea Mobile", "+27821234567", true);
      const landline = await contact(customerId, "ZZ E2E Al Landline", "+27111234567");
      await contact(customerId, "ZZ E2E No Phone", null, true);
      const agent = await contact(agency.customerId, "ZZ E2E Agent", "+27831234567", true);
      await contact(other.customerId, "ZZ E2E Stranger", "+27841234567", true);

      const list = await reportWhatsAppContacts(tx, manager, visitId);
      const complexName = (
        await tx.customer.findUniqueOrThrow({
          where: { id: customerId },
          select: { displayName: true },
        })
      ).displayName;
      expect(list).toEqual([
        {
          id: landline,
          name: "ZZ E2E Al Landline",
          customerName: complexName,
          whatsappOk: false,
          usableNumber: null,
        },
        {
          id: mobile,
          name: "ZZ E2E Bea Mobile",
          customerName: complexName,
          whatsappOk: true,
          usableNumber: "27821234567",
        },
        {
          id: agent,
          name: "ZZ E2E Agent",
          customerName: agency.displayName,
          whatsappOk: true,
          usableNumber: "27831234567",
        },
      ]);
    });
  });
});
