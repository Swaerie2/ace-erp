import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PdfLogo } from "../company/profile";
import { DomainError, ForbiddenError, type Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { makeBillingCustomer, tag } from "../invoices/test-helpers";
import type { EmailAttachment, EmailMessage } from "../portal/email/send";
import { JOB_REPORT_SUBJECT } from "../portal/email/templates";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import type { JobActor } from "./access";
import {
  JOB_REPORT_MESSAGES,
  deliverJobReport,
  getJobReportState,
  jobReportRecipients,
  resendJobReport,
  type JobReportDeps,
  type JobReportRender,
} from "./delivery";
import { resolveFieldSession, startFieldSession } from "./field-sessions";
import { MAX_ACTIVE_REPORT_LINKS, mintReportLink } from "./links";
import type { JobReportDocument } from "./report";
import { memoryPhotoStorage, photoKey, type PhotoStorage } from "./storage";
import { JOB_MESSAGES } from "./store";
import { crew, makeMember, makeTeam, makeVisit, manager } from "./test-helpers";

// Made-up data only, inside a transaction that is always rolled back. Email is never sent: `send` is a fake.

type Tx = Prisma.TransactionClient;

/** 10:00 on Monday 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
const TODAY = "2099-06-15";
const DAY_MS = 86_400_000;
const BASE = "https://portal.example.com";
const PROPERTY_LABEL = "ZZ E2E Report Property";
const MEMBER_NAME = "ZZ E2E Report Member";
const PDF: EmailAttachment = {
  filename: "ACE-job-report-2099-06-15.pdf",
  content: Uint8Array.from([37, 80, 68, 70]),
};

const managerJob: JobActor = { kind: "staff", actor: manager, name: "ZZ E2E Manager Name" };
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

afterEach(() => {
  vi.restoreAllMocks();
});

/** A contact on a customer; returns its (made-up, lowercase) email. */
async function addContact(
  tx: Tx,
  customerId: string,
  opts: { reports: boolean; email?: string | null; name?: string },
): Promise<string | null> {
  const email = opts.email === undefined ? `zz.report.${tag()}@example.com` : opts.email;
  await tx.contact.create({
    data: {
      customerId,
      name: opts.name ?? `ZZ E2E Report Contact ${tag()}`,
      email,
      phone: email === null ? "+27820000001" : null,
      receivesJobReports: opts.reports,
    },
    select: { id: true },
  });
  return email;
}

/**
 * A completed job today at a property of a fresh customer (optionally a complex managed by an agency). The
 * customer's own first contact does not get job reports (the default), so the test adds who does.
 */
async function setUp(
  tx: Tx,
  opts: { agency?: boolean; status?: "COMPLETED" | "IN_PROGRESS" } = {},
) {
  const agency = opts.agency
    ? await makeBillingCustomer(tx, { name: `ZZ E2E Agency ${tag()}` })
    : null;
  const customer = await makeBillingCustomer(tx, {
    name: `ZZ E2E Report Customer ${tag()}`,
    ...(agency ? { managedById: agency.customerId } : {}),
  });
  await tx.property.update({
    where: { id: customer.propertyId },
    data: { label: PROPERTY_LABEL, isComplex: Boolean(agency) },
  });
  const teamId = await makeTeam(tx);
  const memberId = await makeMember(tx, teamId, { name: MEMBER_NAME });
  const visitId = await makeVisit(tx, { propertyId: customer.propertyId, teamId, date: TODAY });
  await tx.visit.update({
    where: { id: visitId },
    data: {
      status: opts.status ?? "COMPLETED",
      arrivedAt: new Date(NOW.getTime() - 3_600_000),
      ...(opts.status === "IN_PROGRESS" ? {} : { completedAt: NOW }),
    },
  });
  return {
    customerId: customer.customerId,
    agencyId: agency?.customerId ?? null,
    teamId,
    memberId,
    visitId,
  };
}

/** The phone handed over to the member, as the app would see it. */
async function handOver(tx: Tx, teamId: string, memberId: string): Promise<JobActor> {
  const { token } = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
  const field = await resolveFieldSession(tx, token, NOW);
  if (!field) throw new Error("the hand-over did not resolve");
  return field;
}

/** A fake email sender that records each message and refuses the addresses in `refuse`. */
function fakeSend(refuse: ReadonlySet<string> = new Set()) {
  const sent: EmailMessage[] = [];
  const send = vi.fn(async (message: EmailMessage) => {
    if (refuse.has(message.to)) throw new Error(`refused ${message.to}`);
    sent.push(message);
  });
  return { sent, send };
}

type RenderCall = {
  doc: JobReportDocument;
  logo: PdfLogo | null;
  photos: ReadonlyMap<string, Uint8Array>;
  omitted: number;
};

/** A fake PDF renderer that records what it was given and returns the made-up PDF bytes. */
function fakeRender(result: () => Promise<Uint8Array> = async () => PDF.content) {
  const calls: RenderCall[] = [];
  const render: JobReportRender = async (doc, logo, photos, omitted) => {
    calls.push({ doc, logo, photos, omitted });
    return result();
  };
  return { calls, render };
}

function deps(
  tx: Tx,
  send: JobReportDeps["send"],
  opts: {
    linkBase?: string | null;
    render?: JobReportRender;
    storage?: PhotoStorage;
  } = {},
): JobReportDeps {
  return {
    store: tx,
    runTx: (fn) => fn(tx),
    send,
    storage: opts.storage ?? memoryPhotoStorage(),
    render: opts.render ?? fakeRender().render,
    linkBase: opts.linkBase === undefined ? BASE : opts.linkBase,
  };
}

const visitState = (tx: Tx, visitId: string) =>
  tx.visit.findUniqueOrThrow({
    where: { id: visitId },
    select: { status: true, reportStatus: true, reportSentAt: true },
  });

const reportAudit = (tx: Tx, visitId: string) =>
  tx.auditLog.findMany({
    where: { entityType: "visit", entityId: visitId, action: { startsWith: "visit.report" } },
    orderBy: { at: "asc" },
    select: { action: true, after: true, actorType: true, actorId: true },
  });

const linksOf = (tx: Tx, visitId: string) =>
  tx.reportLink.findMany({
    where: { visitId },
    orderBy: { createdAt: "asc" },
    select: { tokenHash: true, expiresAt: true, revokedAt: true, createdById: true },
  });

/** The token in the link of an email's text. */
function tokenIn(message: EmailMessage): string {
  const match = /\/r\/([A-Za-z0-9_-]{43}) /.exec(message.text);
  if (!match?.[1]) throw new Error("no link in the email");
  return match[1];
}

describe.skipIf(!dbTestsEnabled)("jobReportRecipients", () => {
  it("a house: the customer's ticked contacts with an email, nobody else", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      const a = await addContact(tx, s.customerId, { reports: true });
      await addContact(tx, s.customerId, { reports: false });
      await addContact(tx, s.customerId, { reports: true, email: null });
      const b = await addContact(tx, s.customerId, { reports: true });
      const other = await setUp(tx);
      await addContact(tx, other.customerId, { reports: true });
      const found = await jobReportRecipients(tx, s.visitId);
      expect(found.sort()).toEqual([a, b].sort());
    }));

  it("a complex with an agency: both customers' ticked contacts, complex first, each address once", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx, { agency: true });
      const shared = `zz.shared.${tag()}@example.com`;
      const complex = await addContact(tx, s.customerId, { reports: true });
      await addContact(tx, s.customerId, { reports: true, email: shared });
      const agency = await addContact(tx, s.agencyId!, { reports: true });
      await addContact(tx, s.agencyId!, { reports: true, email: shared });
      await addContact(tx, s.agencyId!, { reports: false });
      const found = await jobReportRecipients(tx, s.visitId);
      expect(found).toHaveLength(3);
      expect(found.slice(0, 2).sort()).toEqual([complex, shared].sort());
      expect(found[2]).toBe(agency);
    }));

  it("leaves out an archived or anonymised customer's contacts", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx, { agency: true });
      const complex = await addContact(tx, s.customerId, { reports: true });
      await addContact(tx, s.agencyId!, { reports: true });
      await tx.customer.update({
        where: { id: s.agencyId! },
        data: { status: "ARCHIVED", archivedAt: new Date() },
      });
      expect(await jobReportRecipients(tx, s.visitId)).toEqual([complex]);
      await tx.customer.update({ where: { id: s.customerId }, data: { anonymisedAt: new Date() } });
      expect(await jobReportRecipients(tx, s.visitId)).toEqual([]);
    }));
});

describe.skipIf(!dbTestsEnabled)("deliverJobReport", () => {
  it("emails each ticked address once with the PDF and one private link, and marks it sent", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      const a = await addContact(tx, s.customerId, { reports: true });
      const b = await addContact(tx, s.customerId, { reports: true });
      const { sent, send } = fakeSend();
      const outcome = await deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW);
      expect(outcome).toEqual({ kind: "sent", recipients: 2, failedRecipients: 0 });

      expect(sent.map((m) => m.to).sort()).toEqual([a, b].sort());
      for (const m of sent) {
        expect(m.subject).toBe(JOB_REPORT_SUBJECT);
        expect(m.subject).not.toContain(PROPERTY_LABEL);
        expect(m.text).toContain(PROPERTY_LABEL);
        expect(m.text).toContain("15 Jun 2099");
        expect(m.attachments).toEqual([PDF]);
        expect(m.text).toContain(`${BASE}/r/`);
      }
      const token = tokenIn(sent[0]!);
      expect(tokenIn(sent[1]!)).toBe(token);

      const links = await linksOf(tx, s.visitId);
      expect(links).toHaveLength(1);
      expect(links[0]).toEqual({
        tokenHash: sha256(token),
        expiresAt: new Date(NOW.getTime() + 90 * DAY_MS),
        revokedAt: null,
        createdById: manager.id,
      });
      expect(await visitState(tx, s.visitId)).toEqual({
        status: "COMPLETED",
        reportStatus: "SENT",
        reportSentAt: NOW,
      });
      expect(await reportAudit(tx, s.visitId)).toEqual([
        {
          action: "visit.report_sent",
          after: { recipients: 2, link: true },
          actorType: "STAFF",
          actorId: manager.id,
        },
      ]);
    }));

  it("sends from a handed-over phone, as the system with the session, with no staff on the link", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await addContact(tx, s.customerId, { reports: true });
      const field = await handOver(tx, s.teamId, s.memberId);
      const { send } = fakeSend();
      const outcome = await deliverJobReport(deps(tx, send), field, s.visitId, NOW);
      expect(outcome.kind).toBe("sent");
      const [link] = await linksOf(tx, s.visitId);
      expect(link?.createdById).toBeNull();
      const [line] = await reportAudit(tx, s.visitId);
      expect(line?.actorType).toBe("SYSTEM");
      expect(line?.after).toEqual({ recipients: 1, link: true, fieldMemberId: s.memberId });
    }));

  it("from a handed-over phone, builds the PDF itself with the logo and the stored photos", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      const to = await addContact(tx, s.customerId, { reports: true });
      const logoBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
      await tx.companyLogo.upsert({
        where: { id: "singleton" },
        create: { data: logoBytes, contentType: "image/jpeg", byteSize: 4 },
        update: { data: logoBytes, contentType: "image/jpeg", byteSize: 4 },
      });
      const photo = async (phase: "BEFORE" | "AFTER", minute: number) => {
        const id = randomUUID();
        await tx.visitPhoto.create({
          data: {
            id,
            visitId: s.visitId,
            phase,
            state: "STORED",
            byteSize: 200_000,
            thumbSize: 20_000,
            width: 1600,
            height: 1200,
            createdAt: new Date(NOW.getTime() - 3_600_000 + minute * 60_000),
          },
        });
        return id;
      };
      const before = await photo("BEFORE", 1);
      const after = await photo("AFTER", 50);
      const lost = await photo("AFTER", 55);
      const storage = memoryPhotoStorage();
      const small = (n: number) => Uint8Array.from([0xff, 0xd8, n, 0xff, 0xd9]);
      await storage.put(photoKey(s.visitId, before, "small"), small(1), "image/jpeg");
      await storage.put(photoKey(s.visitId, after, "small"), small(2), "image/jpeg");
      await storage.put(photoKey(s.visitId, after, "full"), small(9), "image/jpeg");
      // The third photo's file is not in the storage: it is left out, not a failure.

      const field = await handOver(tx, s.teamId, s.memberId);
      const { calls, render } = fakeRender();
      const { sent, send } = fakeSend();
      const outcome = await deliverJobReport(
        deps(tx, send, { storage, render }),
        field,
        s.visitId,
        NOW,
      );
      expect(outcome).toEqual({ kind: "sent", recipients: 1, failedRecipients: 0 });
      expect(calls).toHaveLength(1);
      const [call] = calls;
      expect(call?.doc.propertyLabel).toBe(PROPERTY_LABEL);
      expect(call?.doc.photoCount).toBe(3);
      expect(call?.logo?.format).toBe("jpg");
      expect([...(call?.logo?.data ?? [])]).toEqual([...logoBytes]);
      expect([...(call?.photos.keys() ?? [])].sort()).toEqual([before, after].sort());
      expect([...(call?.photos.get(after) ?? [])]).toEqual([...small(2)]);
      expect(call?.photos.has(lost)).toBe(false);
      expect(call?.omitted).toBe(1);
      expect(sent.map((m) => m.to)).toEqual([to]);
      expect(sent[0]?.attachments).toEqual([PDF]);
    }));

  it("still sends when the photo storage cannot be read, with every photo left out", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await addContact(tx, s.customerId, { reports: true });
      await tx.visitPhoto.create({
        data: {
          id: randomUUID(),
          visitId: s.visitId,
          phase: "BEFORE",
          state: "STORED",
          byteSize: 1,
          thumbSize: 1,
          width: 1,
          height: 1,
        },
      });
      const storage = memoryPhotoStorage();
      storage.failing.get = true;
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const { calls, render } = fakeRender();
      const { send } = fakeSend();
      const outcome = await deliverJobReport(
        deps(tx, send, { storage, render }),
        managerJob,
        s.visitId,
        NOW,
      );
      expect(outcome.kind).toBe("sent");
      expect(calls[0]?.photos.size).toBe(0);
      expect(calls[0]?.omitted).toBe(1);
      expect(JSON.stringify(logged.mock.calls)).not.toContain("visits/");
    }));

  it("refuses another team's phone and crew of another team, changing nothing", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await addContact(tx, s.customerId, { reports: true });
      const other = await setUp(tx);
      const field = await handOver(tx, other.teamId, other.memberId);
      const crewJob: JobActor = { kind: "staff", actor: crew, name: "ZZ E2E Crew" };
      const { send } = fakeSend();
      for (const who of [field, crewJob]) {
        await expect(deliverJobReport(deps(tx, send), who, s.visitId, NOW)).rejects.toThrow(
          JOB_MESSAGES.jobNotFound,
        );
      }
      expect(send).not.toHaveBeenCalled();
      expect((await visitState(tx, s.visitId)).reportStatus).toBe("NOT_SENT");
    }));

  it("claims the report first, so two sends at once email each address only once", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await addContact(tx, s.customerId, { reports: true });
      await addContact(tx, s.customerId, { reports: true });
      const { sent, send } = fakeSend();
      const outcomes = await Promise.all([
        deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW),
        deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW),
      ]);
      expect(outcomes.map((o) => o.kind).sort()).toEqual(["sent", "skipped"]);
      expect(sent).toHaveLength(2);
      expect(await deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW)).toEqual({
        kind: "skipped",
      });
      expect(sent).toHaveLength(2);
      expect(await linksOf(tx, s.visitId)).toHaveLength(1);
    }));

  it("shows Report not sent while it is sending, so a crash part way leaves FAILED", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await addContact(tx, s.customerId, { reports: true });
      let during: string | null = null;
      const send = vi.fn(async () => {
        during = (await visitState(tx, s.visitId)).reportStatus;
      });
      await deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW);
      expect(during).toBe("FAILED");
    }));

  it("does nothing for a job that is not completed", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx, { status: "IN_PROGRESS" });
      await addContact(tx, s.customerId, { reports: true });
      const { send } = fakeSend();
      expect(await deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW)).toEqual({
        kind: "skipped",
      });
      expect(send).not.toHaveBeenCalled();
      expect((await visitState(tx, s.visitId)).reportStatus).toBe("NOT_SENT");
      expect(await reportAudit(tx, s.visitId)).toEqual([]);
    }));

  it("records when no one is ticked, with no link and no email", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await addContact(tx, s.customerId, { reports: false });
      const { send } = fakeSend();
      expect(await deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW)).toEqual({
        kind: "no_recipients",
      });
      expect(send).not.toHaveBeenCalled();
      expect(await visitState(tx, s.visitId)).toMatchObject({
        reportStatus: "NO_RECIPIENTS",
        reportSentAt: null,
      });
      expect(await linksOf(tx, s.visitId)).toEqual([]);
      expect((await reportAudit(tx, s.visitId)).map((l) => [l.action, l.after])).toEqual([
        ["visit.report_failed", { reason: "no_recipients" }],
      ]);
    }));

  it("is sent when some addresses are refused, counting them, and never logs an address", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      const good = await addContact(tx, s.customerId, { reports: true });
      const bad = (await addContact(tx, s.customerId, { reports: true }))!;
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const { sent, send } = fakeSend(new Set([bad]));
      const outcome = await deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW);
      expect(outcome).toEqual({ kind: "sent", recipients: 1, failedRecipients: 1 });
      expect(sent.map((m) => m.to)).toEqual([good]);
      expect((await visitState(tx, s.visitId)).reportStatus).toBe("SENT");
      expect((await reportAudit(tx, s.visitId))[0]?.after).toEqual({
        recipients: 1,
        failedRecipients: 1,
        link: true,
      });
      const printed = JSON.stringify(logged.mock.calls);
      expect(printed).not.toContain("example.com");
      expect(printed).not.toContain(tokenIn(sent[0]!));
    }));

  it("is failed when every address is refused, and the unused link is cancelled", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      const a = (await addContact(tx, s.customerId, { reports: true }))!;
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { send } = fakeSend(new Set([a]));
      expect(await deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW)).toEqual({
        kind: "failed",
        reason: "send",
      });
      expect(await visitState(tx, s.visitId)).toMatchObject({
        reportStatus: "FAILED",
        reportSentAt: null,
      });
      const [link] = await linksOf(tx, s.visitId);
      expect(link?.revokedAt).toEqual(NOW);
      expect((await reportAudit(tx, s.visitId)).map((l) => l.after)).toEqual([
        { reason: "send", recipients: 0, failedRecipients: 1 },
      ]);
    }));

  it("is failed, with no email and no link, when the PDF cannot be made", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await addContact(tx, s.customerId, { reports: true });
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { send } = fakeSend();
      for (const render of [
        fakeRender(async () => {
          throw new Error("ZZ E2E render failed");
        }).render,
        fakeRender(async () => new Uint8Array(16 * 1024 * 1024)).render,
      ]) {
        await tx.visit.update({ where: { id: s.visitId }, data: { reportStatus: "NOT_SENT" } });
        expect(
          await deliverJobReport(deps(tx, send, { render }), managerJob, s.visitId, NOW),
        ).toEqual({ kind: "failed", reason: "attachment" });
      }
      expect(send).not.toHaveBeenCalled();
      expect(await linksOf(tx, s.visitId)).toEqual([]);
      expect((await visitState(tx, s.visitId)).reportStatus).toBe("FAILED");
    }));

  it("sends nothing and makes no link when the customer is anonymised or archived while it is prepared", () =>
    withRollback(async (tx) => {
      for (const change of [
        { anonymisedAt: NOW },
        { archivedAt: NOW },
        { status: "ARCHIVED" as const },
      ]) {
        const s = await setUp(tx);
        await addContact(tx, s.customerId, { reports: true });
        // The PDF is drawn after the addresses were read and before the link is made: anonymising (or
        // archiving) at that moment is the race the visit lock and the second read close.
        const { render } = fakeRender(async () => {
          await tx.customer.update({ where: { id: s.customerId }, data: change });
          return PDF.content;
        });
        const { sent, send } = fakeSend();
        const outcome = await deliverJobReport(
          deps(tx, send, { render }),
          managerJob,
          s.visitId,
          NOW,
        );
        expect(outcome).toEqual({ kind: "failed", reason: "customer" });
        expect(sent).toEqual([]);
        expect(await linksOf(tx, s.visitId)).toEqual([]);
        expect(await visitState(tx, s.visitId)).toMatchObject({ reportStatus: "FAILED" });
        expect((await reportAudit(tx, s.visitId)).map((r) => r.after)).toEqual([
          { reason: "customer" },
        ]);
      }
    }));

  it("sends nothing to a customer already anonymised, and leaves no link", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await addContact(tx, s.customerId, { reports: true });
      await tx.customer.update({ where: { id: s.customerId }, data: { anonymisedAt: NOW } });
      const { sent, send } = fakeSend();
      expect(await deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW)).toEqual({
        kind: "no_recipients",
      });
      expect(sent).toEqual([]);
      expect(await linksOf(tx, s.visitId)).toEqual([]);
    }));

  it("sends without a link when there is no link address", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await addContact(tx, s.customerId, { reports: true });
      const { sent, send } = fakeSend();
      const outcome = await deliverJobReport(
        deps(tx, send, { linkBase: null }),
        managerJob,
        s.visitId,
        NOW,
      );
      expect(outcome.kind).toBe("sent");
      expect(sent[0]?.text).not.toContain("View the photos");
      expect(await linksOf(tx, s.visitId)).toEqual([]);
      expect((await reportAudit(tx, s.visitId))[0]?.after).toEqual({ recipients: 1, link: false });
    }));

  it("writes nothing personal in the audit trail", () =>
    withRollback(async (tx) => {
      const since = new Date(Date.now() - 60_000);
      const s = await setUp(tx, { agency: true });
      const name = `ZZ E2E Secret Person ${tag()}`;
      const email = (await addContact(tx, s.customerId, { reports: true, name }))!;
      const refused = (await addContact(tx, s.agencyId!, { reports: true }))!;
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { sent, send } = fakeSend(new Set([refused]));
      await deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW);
      await resendJobReport(deps(tx, send), manager, s.visitId, NOW);
      const token = tokenIn(sent[0]!);
      const lines = await tx.auditLog.findMany({
        where: { at: { gte: since } },
        select: { action: true, after: true, before: true, entityType: true, entityId: true },
      });
      const text = JSON.stringify(lines);
      for (const secret of [email, refused, name, PROPERTY_LABEL, token, "example.com", BASE]) {
        expect(text).not.toContain(secret);
      }
    }));
});

describe.skipIf(!dbTestsEnabled)("resendJobReport", () => {
  it("sends again from any state, with a new link, for owner or manager", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await addContact(tx, s.customerId, { reports: false });
      const { sent, send } = fakeSend();
      expect((await deliverJobReport(deps(tx, send), managerJob, s.visitId, NOW)).kind).toBe(
        "no_recipients",
      );
      await addContact(tx, s.customerId, { reports: true });
      const later = new Date(NOW.getTime() + 60_000);
      expect(await resendJobReport(deps(tx, send), manager, s.visitId, later)).toEqual({
        kind: "sent",
        recipients: 1,
        failedRecipients: 0,
      });
      expect(await visitState(tx, s.visitId)).toMatchObject({
        reportStatus: "SENT",
        reportSentAt: later,
      });
      const evenLater = new Date(NOW.getTime() + 120_000);
      expect((await resendJobReport(deps(tx, send), manager, s.visitId, evenLater)).kind).toBe(
        "sent",
      );
      expect(sent).toHaveLength(2);
      expect(tokenIn(sent[0]!)).not.toBe(tokenIn(sent[1]!));
      expect(await linksOf(tx, s.visitId)).toHaveLength(2);
      expect((await visitState(tx, s.visitId)).reportSentAt).toEqual(evenLater);
      const lines = await reportAudit(tx, s.visitId);
      expect(lines.map((l) => [l.action, l.after])).toEqual([
        ["visit.report_failed", { reason: "no_recipients" }],
        ["visit.report_sent", { recipients: 1, link: true, resent: true }],
        ["visit.report_sent", { recipients: 1, link: true, resent: true }],
      ]);
    }));

  it("refuses crew, an unfinished job and an unknown one", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx, { status: "IN_PROGRESS" });
      await addContact(tx, s.customerId, { reports: true });
      const { send } = fakeSend();
      await expect(resendJobReport(deps(tx, send), crew, s.visitId, NOW)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      const refusal = await resendJobReport(deps(tx, send), manager, s.visitId, NOW).catch(
        (e: unknown) => e,
      );
      expect(refusal).toBeInstanceOf(DomainError);
      expect((refusal as Error).message).toBe(JOB_REPORT_MESSAGES.notCompleted);
      for (const id of [randomUUID(), "nonsense"]) {
        await expect(resendJobReport(deps(tx, send), manager, id, NOW)).rejects.toThrow(
          JOB_MESSAGES.visitNotFound,
        );
      }
      expect(send).not.toHaveBeenCalled();
    }));
});

describe.skipIf(!dbTestsEnabled)("getJobReportState", () => {
  it("gives the report state and how many would get it, never an address, for owner or manager", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx, { agency: true });
      const before = await getJobReportState(tx, manager, s.visitId.toUpperCase());
      expect(before).toEqual({
        date: TODAY,
        visitStatus: "COMPLETED",
        reportStatus: "NOT_SENT",
        reportSentAt: null,
        recipients: 0,
        customerId: s.customerId,
      });
      await addContact(tx, s.customerId, { reports: true });
      await addContact(tx, s.agencyId!, { reports: true });
      await addContact(tx, s.agencyId!, { reports: false });
      const { send } = fakeSend();
      await resendJobReport(deps(tx, send), manager, s.visitId, NOW);
      const after = await getJobReportState(tx, manager, s.visitId);
      expect(after).toEqual({
        date: TODAY,
        visitStatus: "COMPLETED",
        reportStatus: "SENT",
        reportSentAt: NOW,
        recipients: 2,
        customerId: s.customerId,
      });
      expect(JSON.stringify(after)).not.toContain("@");
    }));

  it("refuses crew and an unknown job", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      await expect(getJobReportState(tx, crew, s.visitId)).rejects.toBeInstanceOf(ForbiddenError);
      for (const id of [randomUUID(), "nonsense"]) {
        await expect(getJobReportState(tx, manager, id)).rejects.toThrow(
          JOB_MESSAGES.visitNotFound,
        );
      }
    }));
});

describe.skipIf(!dbTestsEnabled)("mintReportLink", () => {
  it("stores only the hash, works for 90 days and keeps at most 10 links working", () =>
    withRollback(async (tx) => {
      const s = await setUp(tx);
      const staff: Actor = manager;
      const tokens: string[] = [];
      for (let i = 0; i < MAX_ACTIVE_REPORT_LINKS + 2; i += 1) {
        const made = await mintReportLink(tx, staff, s.visitId, new Date(NOW.getTime() + i));
        expect(made.expiresAt).toEqual(new Date(NOW.getTime() + i + 90 * DAY_MS));
        tokens.push(made.token);
      }
      expect(MAX_ACTIVE_REPORT_LINKS).toBe(10);
      const links = await linksOf(tx, s.visitId);
      expect(links.map((l) => l.tokenHash)).toEqual(tokens.map(sha256));
      expect(links.filter((l) => l.revokedAt === null)).toHaveLength(10);
      expect(links[0]?.revokedAt).not.toBeNull();
      expect(links[1]?.revokedAt).not.toBeNull();
      const lines = await reportAudit(tx, s.visitId);
      expect(JSON.stringify(lines)).not.toContain(tokens[0]!);
    }));
});
