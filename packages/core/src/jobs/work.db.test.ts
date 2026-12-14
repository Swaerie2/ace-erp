import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError, type Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { auditFor } from "../invoices/test-helpers";
import { fromDateString } from "../quotes/reference";
import { makePlanDay, PLAN_DATE, PLAN_NOW } from "../routes/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import type { JobActor } from "./access";
import { endFieldSession, resolveFieldSession, startFieldSession } from "./field-sessions";
import type { PhotoPhaseValue } from "./labels";
import type { CompletionInput } from "./schemas";
import { JOB_MESSAGES } from "./store";
import {
  changedWhileLocking,
  crew,
  makeJobProperty,
  makeMember,
  makeMonthlyAgreement,
  makeRound,
  makeStaff,
  makeTeam,
  makeVisit,
  manager,
  owner,
  UNTOUCHED,
} from "./test-helpers";
import {
  addCorrection,
  addUnitOnSite,
  arrive,
  completeVisit,
  getDayList,
  getJob,
  JobIncompleteError,
  markNotDone,
  setItem,
  setUnitNote,
} from "./work";

type Tx = Prisma.TransactionClient;

/** 10:00 on Monday 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
const LATER = new Date("2099-06-15T09:30:00.000Z");
const TODAY = "2099-06-15";
const YESTERDAY = "2099-06-14";
const TOMORROW = "2099-06-16";

const MEMBER_NAME = "ZZ E2E Sipho Field";
const STAFF_NAME = "ZZ E2E Lerato Crew";
const MANAGER_NAME = "ZZ E2E Manager Name";
const SITE_NAME = "ZZ E2E Mrs Site Signer";
const UNDONE_REASON = "ZZ E2E hedge too wet today";
const UNIT_REASON = "ZZ E2E tenant refused entry";
const JOB_NOTE = "ZZ E2E left the gate closed";
const CORRECTION = "ZZ E2E the hedge was done after all";
const ITEMS = ["ZZ E2E Mow", "ZZ E2E Edge"];

/** A small valid signature: one stroke of 8 points. */
const SIGNATURE: [number, number][][] = [
  Array.from({ length: 8 }, (_, i): [number, number] => [10 + i * 10, 20 + i * 5]),
];

const signedOff = (note: string | null = JOB_NOTE): CompletionInput => ({
  note,
  teamSignature: SIGNATURE,
  site: { signed: true, name: SITE_NAME, strokes: SIGNATURE },
});

const staffJob = (actor: Actor, name: string): JobActor => ({ kind: "staff", actor, name });
const managerJob = staffJob(manager, MANAGER_NAME);

async function refusal(attempt: Promise<unknown>): Promise<Error> {
  const error = await attempt.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(Error);
  return error as Error;
}

async function expectMessage(attempt: Promise<unknown>, message: string) {
  const error = await refusal(attempt);
  expect(error).toBeInstanceOf(DomainError);
  expect(error.message).toBe(message);
}

const expectNotFound = (attempt: Promise<unknown>) =>
  expectMessage(attempt, JOB_MESSAGES.jobNotFound);

/**
 * Team A with a member (linked to a crew account) and team B; a house, and visits of team A yesterday, today
 * and tomorrow, and of team B today.
 */
async function setUp(tx: Tx, opts: { isComplex?: boolean } = {}) {
  const teamA = await makeTeam(tx, { name: "ZZ E2E Team Alpha" });
  const teamB = await makeTeam(tx);
  const staff = await makeStaff(tx);
  const member = await makeMember(tx, teamA, { name: MEMBER_NAME, staffUserId: staff.id });
  const property = await makeJobProperty(tx, opts.isComplex ? { isComplex: true } : {});
  await tx.property.update({
    where: { id: property.propertyId },
    data: {
      addressLine1: "12 Made Up Street",
      addressLine2: "Block B",
      suburb: "Testville",
      city: "Faketown",
      postalCode: "0001",
      accessNotes: "ZZ E2E gate code 0000",
    },
  });
  const visit = (teamId: string, date: string) =>
    makeVisit(tx, { propertyId: property.propertyId, teamId, date, items: ITEMS });
  return {
    ...property,
    teamA,
    teamB,
    member,
    crewJob: staffJob({ id: staff.id, role: "CREW" }, STAFF_NAME),
    today: await visit(teamA, TODAY),
    yesterday: await visit(teamA, YESTERDAY),
    tomorrow: await visit(teamA, TOMORROW),
    otherTeam: await visit(teamB, TODAY),
  };
}
type SetUp = Awaited<ReturnType<typeof setUp>>;

/** The phone handed over to the member of team A, as the app would see it. */
async function handOver(tx: Tx, s: SetUp): Promise<JobActor> {
  const { token } = await startFieldSession(
    tx,
    manager,
    { teamId: s.teamA, memberId: s.member },
    NOW,
  );
  const field = await resolveFieldSession(tx, token, NOW);
  if (!field) throw new Error("the hand-over did not resolve");
  return field;
}

async function addPhoto(
  tx: Tx,
  visitId: string,
  phase: PhotoPhaseValue,
  opts: { unitId?: string | null; uploading?: boolean } = {},
): Promise<string> {
  const photo = await tx.visitPhoto.create({
    data: {
      id: randomUUID(),
      visitId,
      unitId: opts.unitId ?? null,
      phase,
      state: opts.uploading ? "UPLOADING" : "STORED",
      byteSize: 200_000,
      thumbSize: 20_000,
      width: 1600,
      height: 1200,
    },
    select: { id: true },
  });
  return photo.id;
}

const itemsOf = (tx: Tx, visitId: string) =>
  tx.visitItem.findMany({
    where: { visitId },
    orderBy: { sortOrder: "asc" },
    select: { id: true, done: true, undoneReason: true },
  });

const visitRow = (tx: Tx, visitId: string) =>
  tx.visit.findUniqueOrThrow({
    where: { id: visitId },
    select: {
      status: true,
      arrivedAt: true,
      completedAt: true,
      note: true,
      notDoneReason: true,
      notDoneNote: true,
      siteNoSignReason: true,
      updatedAt: true,
    },
  });

const untouch = (tx: Tx, visitId: string) =>
  tx.visit.update({ where: { id: visitId }, data: { updatedAt: UNTOUCHED } });

/** Every audit line written in this test's transaction, as text. */
async function allAuditText(tx: Tx, since: Date): Promise<string> {
  const rows = await tx.auditLog.findMany({
    where: { at: { gte: since } },
    select: { action: true, after: true, before: true, entityType: true, entityId: true },
  });
  return JSON.stringify(rows);
}

/** Arrives and ticks every line done, as the actor. */
async function workThrough(tx: Tx, who: JobActor, visitId: string) {
  await arrive(tx, who, visitId, NOW);
  for (const item of await itemsOf(tx, visitId)) {
    await setItem(tx, who, visitId, item.id, { done: true }, NOW);
  }
}

describe.skipIf(!dbTestsEnabled)("doing a house job on a handed-over phone", () => {
  it("goes from the day list to a completed job with both sign-offs", async () => {
    await withRollback(async (tx) => {
      const started = new Date(Date.now() - 60_000);
      const s = await setUp(tx);
      const field = await handOver(tx, s);

      // The day list: options are ignored for a handed-over phone.
      const day = await getDayList(tx, field, { teamId: s.teamB, date: TOMORROW }, NOW);
      expect(day.teamName).toBe("ZZ E2E Team Alpha");
      expect(day.date).toBe(TODAY);
      expect(day.visits.map((v) => v.id)).toEqual([s.today]);
      const card = day.visits[0]!;
      expect(card).toEqual({
        id: s.today,
        position: 1,
        status: "PLANNED",
        customerName: expect.any(String),
        propertyLabel: expect.any(String),
        address: "12 Made Up Street, Block B",
        suburb: "Testville",
        mapUrl:
          "https://www.google.com/maps/search/?api=1&query=" +
          encodeURIComponent("12 Made Up Street, Block B, Testville, Faketown, 0001"),
        itemCount: 2,
        teamId: s.teamA,
        joint: null,
        leadTeamName: null,
        locked: false,
        windowText: null,
      });

      // Arrive, twice: the first time stays and the second press writes nothing.
      await arrive(tx, field, s.today, NOW);
      await untouch(tx, s.today);
      await arrive(tx, field, s.today, LATER);
      const arrived = await visitRow(tx, s.today);
      expect(arrived.status).toBe("IN_PROGRESS");
      expect(arrived.arrivedAt).toEqual(NOW);
      expect(arrived.updatedAt).toEqual(UNTOUCHED);

      // The work list.
      const [mow, edge] = await itemsOf(tx, s.today);
      await setItem(tx, field, s.today, mow!.id, { done: true }, NOW);
      await setItem(tx, field, s.today, edge!.id, { done: false, reason: UNDONE_REASON }, NOW);
      expect(await itemsOf(tx, s.today)).toEqual([
        { id: mow!.id, done: true, undoneReason: null },
        { id: edge!.id, done: false, undoneReason: UNDONE_REASON },
      ]);

      await addPhoto(tx, s.today, "BEFORE");
      await addPhoto(tx, s.today, "AFTER");

      const job = await getJob(tx, field, s.today, NOW);
      expect(job.status).toBe("IN_PROGRESS");
      expect(job.photos).toHaveLength(2);
      expect(job.accessNotes).toBe("ZZ E2E gate code 0000");

      await completeVisit(tx, field, s.today, signedOff(), LATER);
      const done = await visitRow(tx, s.today);
      expect(done.status).toBe("COMPLETED");
      expect(done.completedAt).toEqual(LATER);
      expect(done.arrivedAt).toEqual(NOW);
      expect(done.note).toBe(JOB_NOTE);
      expect(done.siteNoSignReason).toBeNull();
      const signOffs = await tx.visitSignOff.findMany({
        where: { visitId: s.today },
        orderBy: { kind: "asc" },
        select: { kind: true, name: true, strokes: true },
      });
      expect(signOffs).toEqual([
        { kind: "TEAM", name: MEMBER_NAME, strokes: SIGNATURE },
        { kind: "SITE", name: SITE_NAME, strokes: SIGNATURE },
      ]);

      const after = await getJob(tx, field, s.today, LATER);
      expect(after.signOffs).toEqual([
        { kind: "TEAM", name: MEMBER_NAME, strokes: SIGNATURE },
        { kind: "SITE", name: SITE_NAME, strokes: SIGNATURE },
      ]);
      expect(after.completedAt).toEqual(LATER);

      const lines = await auditFor(tx, "visit", s.today);
      expect(lines.map((l) => l.action)).toEqual([
        "visit.arrived",
        "visit.item_set",
        "visit.item_set",
        "visit.completed",
      ]);
      for (const line of lines) {
        expect(line.after).toMatchObject({ fieldMemberId: s.member });
      }
      const text = await allAuditText(tx, started);
      for (const secret of [
        MEMBER_NAME,
        SITE_NAME,
        UNDONE_REASON,
        JOB_NOTE,
        "Made Up Street",
        "Team Alpha",
      ]) {
        expect(text).not.toContain(secret);
      }
    });
  });

  it("refuses to complete with every problem listed together, and writes nothing", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      await arrive(tx, field, s.today, NOW);
      const [mow] = await itemsOf(tx, s.today);
      await setItem(tx, field, s.today, mow!.id, { done: true }, NOW);
      // A before photo still on its way, and a not-done photo, which never counts as an after.
      await addPhoto(tx, s.today, "BEFORE", { uploading: true });
      await addPhoto(tx, s.today, "NOT_DONE");
      await untouch(tx, s.today);

      const error = await refusal(completeVisit(tx, field, s.today, signedOff(), LATER));
      expect(error).toBeInstanceOf(JobIncompleteError);
      expect(error).toBeInstanceOf(DomainError);
      expect((error as JobIncompleteError).problems).toEqual([
        'Tick "ZZ E2E Edge" as done, or say why it was not done.',
        "Wait for 1 photo to finish uploading.",
        "Add an after photo.",
      ]);
      for (const problem of (error as JobIncompleteError).problems) {
        expect(problem).not.toContain("—");
      }
      const row = await visitRow(tx, s.today);
      expect(row.status).toBe("IN_PROGRESS");
      expect(row.updatedAt).toEqual(UNTOUCHED);
      expect(await tx.visitSignOff.count({ where: { visitId: s.today } })).toBe(0);
    });
  });

  it("refuses to complete a job nobody arrived at, and a second time once completed", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      await expectMessage(
        completeVisit(tx, field, s.today, signedOff(), NOW),
        JOB_MESSAGES.jobNotArrived,
      );

      await workThrough(tx, field, s.today);
      await addPhoto(tx, s.today, "BEFORE");
      await addPhoto(tx, s.today, "AFTER");
      await completeVisit(tx, field, s.today, signedOff(), LATER);
      await untouch(tx, s.today);
      const lines = (await auditFor(tx, "visit", s.today)).length;

      await expectMessage(
        completeVisit(tx, field, s.today, signedOff("ZZ E2E other note"), LATER),
        JOB_MESSAGES.jobCompleted,
      );
      const row = await visitRow(tx, s.today);
      expect(row.note).toBe(JOB_NOTE);
      expect(row.updatedAt).toEqual(UNTOUCHED);
      expect(await tx.visitSignOff.count({ where: { visitId: s.today } })).toBe(2);
      expect(await auditFor(tx, "visit", s.today)).toHaveLength(lines);
    });
  });

  it("refuses every change after completion, except a correction from the office", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      await workThrough(tx, field, s.today);
      await addPhoto(tx, s.today, "BEFORE");
      await addPhoto(tx, s.today, "AFTER");
      await completeVisit(tx, field, s.today, signedOff(), LATER);
      await untouch(tx, s.today);
      const [mow] = await itemsOf(tx, s.today);
      const closed = JOB_MESSAGES.jobCompleted;

      for (const who of [field, managerJob]) {
        await expectMessage(arrive(tx, who, s.today, LATER), closed);
        await expectMessage(setItem(tx, who, s.today, mow!.id, { done: null }, LATER), closed);
        await expectMessage(
          markNotDone(tx, who, s.today, { reason: "RAIN", note: null }, LATER),
          closed,
        );
        await expectMessage(completeVisit(tx, who, s.today, signedOff(), LATER), closed);
      }
      expect((await visitRow(tx, s.today)).updatedAt).toEqual(UNTOUCHED);
      expect(await itemsOf(tx, s.today)).toEqual([
        { id: mow!.id, done: true, undoneReason: null },
        expect.objectContaining({ done: true }),
      ]);

      // The correction: management only, completed jobs only, and the original stays.
      await expect(addCorrection(tx, crew, s.today, CORRECTION)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expectMessage(
        addCorrection(tx, manager, s.yesterday, CORRECTION),
        JOB_MESSAGES.notCompleted,
      );
      await expectMessage(addCorrection(tx, manager, s.today, "   "), "Enter the correction.");
      const started = new Date(Date.now() - 60_000);
      const { id } = await addCorrection(tx, owner, s.today, CORRECTION);
      const job = await getJob(tx, field, s.today, LATER);
      expect(job.corrections).toEqual([{ id, text: CORRECTION, createdAt: expect.any(Date) }]);
      expect(job.note).toBe(JOB_NOTE);
      const lines = await auditFor(tx, "visit", s.today);
      expect(lines.at(-1)).toMatchObject({
        action: "visit.correction_added",
        actorId: owner.id,
        after: { correctionId: id },
      });
      expect(await allAuditText(tx, started)).not.toContain(CORRECTION);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("doing a complex job as a crew account", () => {
  it("adds a unit on site, notes a unit, and completes without a site signature", async () => {
    await withRollback(async (tx) => {
      const started = new Date(Date.now() - 60_000);
      const s = await setUp(tx, { isComplex: true });
      const known = await tx.propertyUnit.create({
        data: { propertyId: s.propertyId, label: "3" },
        select: { id: true },
      });
      const who = s.crewJob;
      await workThrough(tx, who, s.today);

      // A missing unit number, added on the spot (one label, the word "Unit" left off).
      const added = await addUnitOnSite(tx, who, s.today, "Unit 12, rear", NOW);
      const unit = await tx.propertyUnit.findUniqueOrThrow({
        where: { id: added.unitId },
        select: { label: true, propertyId: true },
      });
      expect(unit).toEqual({ label: "12, rear", propertyId: s.propertyId });
      // The same number again is the same unit and writes nothing.
      const customerLines = (await auditFor(tx, "customer", s.customerId)).length;
      expect(await addUnitOnSite(tx, who, s.today, "unit 12, REAR", NOW)).toEqual(added);
      expect(await auditFor(tx, "customer", s.customerId)).toHaveLength(customerLines);
      await expectMessage(addUnitOnSite(tx, who, s.today, "Unit", NOW), "Enter a unit number.");

      // Common area: before and after. Unit 3: both. Unit 12: before only, with a reason.
      await addPhoto(tx, s.today, "BEFORE");
      await addPhoto(tx, s.today, "AFTER");
      await addPhoto(tx, s.today, "BEFORE", { unitId: known.id });
      await addPhoto(tx, s.today, "AFTER", { unitId: known.id });
      await addPhoto(tx, s.today, "BEFORE", { unitId: added.unitId });
      const incomplete = await refusal(completeVisit(tx, who, s.today, signedOff(null), LATER));
      expect((incomplete as JobIncompleteError).problems).toEqual([
        "Unit 12, rear needs an after photo, or a reason.",
      ]);

      await setUnitNote(tx, who, s.today, added.unitId, UNIT_REASON, NOW);
      // Saying the same again writes nothing; an empty reason removes the note.
      const visitLines = (await auditFor(tx, "visit", s.today)).length;
      await setUnitNote(tx, who, s.today, added.unitId, UNIT_REASON, NOW);
      expect(await auditFor(tx, "visit", s.today)).toHaveLength(visitLines);
      await setUnitNote(tx, who, s.today, added.unitId, "", NOW);
      expect(await tx.visitUnitNote.count({ where: { visitId: s.today } })).toBe(0);
      await setUnitNote(tx, who, s.today, added.unitId, "", NOW);
      expect(await auditFor(tx, "visit", s.today)).toHaveLength(visitLines + 1);
      await setUnitNote(tx, who, s.today, added.unitId, UNIT_REASON, NOW);

      const job = await getJob(tx, who, s.today, NOW);
      expect(job.isComplex).toBe(true);
      expect(job.units).toEqual([
        { id: known.id, label: "3", archived: false },
        { id: added.unitId, label: "12, rear", archived: false },
      ]);
      expect(job.unitNotes).toEqual([{ unitId: added.unitId, reason: UNIT_REASON }]);

      await completeVisit(
        tx,
        who,
        s.today,
        { note: null, teamSignature: SIGNATURE, site: { signed: false, reason: "NOBODY" } },
        LATER,
      );
      const row = await visitRow(tx, s.today);
      expect(row.status).toBe("COMPLETED");
      expect(row.siteNoSignReason).toBe("NOBODY");
      expect(row.note).toBeNull();
      const signOffs = await tx.visitSignOff.findMany({
        where: { visitId: s.today },
        select: { kind: true, name: true },
      });
      expect(signOffs).toEqual([{ kind: "TEAM", name: STAFF_NAME }]);

      // After completion the unit functions refuse too.
      await expectMessage(
        setUnitNote(tx, who, s.today, added.unitId, "", LATER),
        JOB_MESSAGES.jobCompleted,
      );
      await expectMessage(addUnitOnSite(tx, who, s.today, "99", LATER), JOB_MESSAGES.jobCompleted);
      expect(
        await tx.propertyUnit.count({ where: { propertyId: s.propertyId, label: "99" } }),
      ).toBe(0);

      const text = await allAuditText(tx, started);
      for (const secret of [STAFF_NAME, UNIT_REASON, "12, rear", "Made Up Street"]) {
        expect(text).not.toContain(secret);
      }
      const lines = await auditFor(tx, "visit", s.today);
      expect(lines.at(-1)).toMatchObject({
        action: "visit.completed",
        actorId: who.kind === "staff" ? who.actor.id : null,
        after: { siteSigned: false, siteNoSignReason: "NOBODY" },
      });
    });
  });

  it("refuses unit work on a house and a unit of another property", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const other = await makeJobProperty(tx, { isComplex: true });
      const foreign = await tx.propertyUnit.create({
        data: { propertyId: other.propertyId, label: "1" },
        select: { id: true },
      });
      await arrive(tx, s.crewJob, s.today, NOW);
      await expectMessage(addUnitOnSite(tx, s.crewJob, s.today, "4", NOW), JOB_MESSAGES.noUnits);
      await expectMessage(
        setUnitNote(tx, s.crewJob, s.today, foreign.id, UNIT_REASON, NOW),
        JOB_MESSAGES.noUnits,
      );
      await tx.property.update({ where: { id: s.propertyId }, data: { isComplex: true } });
      await expectMessage(
        setUnitNote(tx, s.crewJob, s.today, foreign.id, UNIT_REASON, NOW),
        JOB_MESSAGES.unitNotFound,
      );
      await expectMessage(
        setUnitNote(tx, s.crewJob, s.today, "not-a-uuid", UNIT_REASON, NOW),
        JOB_MESSAGES.unitNotFound,
      );
      await expectMessage(
        setUnitNote(tx, s.crewJob, s.today, foreign.id, "x".repeat(201), NOW),
        "Keep this under 200 characters.",
      );
      expect(await tx.visitUnitNote.count({ where: { visitId: s.today } })).toBe(0);
      expect(await tx.propertyUnit.count({ where: { propertyId: s.propertyId } })).toBe(0);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("the work list and arriving", () => {
  it("checks the line, the reason and the state, and writes nothing for the same answer", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      const [mow] = await itemsOf(tx, s.today);
      const [foreign] = await itemsOf(tx, s.otherTeam);

      await expectMessage(
        setItem(tx, field, s.today, mow!.id, { done: true }, NOW),
        JOB_MESSAGES.jobNotArrived,
      );
      await arrive(tx, field, s.today, NOW);
      await expectMessage(
        setItem(tx, field, s.today, foreign!.id, { done: true }, NOW),
        JOB_MESSAGES.itemNotFound,
      );
      await expectMessage(
        setItem(tx, field, s.today, "nope", { done: true }, NOW),
        JOB_MESSAGES.itemNotFound,
      );
      await expectMessage(
        setItem(tx, field, s.today, mow!.id, { done: false, reason: "" }, NOW),
        "Say why in a few words.",
      );
      await expectMessage(
        setItem(tx, field, s.today, mow!.id, { done: false, reason: "x".repeat(201) }, NOW),
        "Keep this under 200 characters.",
      );

      await setItem(tx, field, s.today, mow!.id, { done: false, reason: UNDONE_REASON }, NOW);
      const lines = (await auditFor(tx, "visit", s.today)).length;
      await untouch(tx, s.today);
      await setItem(tx, field, s.today, mow!.id, { done: false, reason: UNDONE_REASON }, NOW);
      expect(await auditFor(tx, "visit", s.today)).toHaveLength(lines);
      expect((await visitRow(tx, s.today)).updatedAt).toEqual(UNTOUCHED);

      // Clearing the tick clears the reason too.
      await setItem(tx, field, s.today, mow!.id, { done: null }, NOW);
      expect((await itemsOf(tx, s.today))[0]).toEqual({
        id: mow!.id,
        done: null,
        undoneReason: null,
      });
      expect((await auditFor(tx, "visit", s.today)).at(-1)).toMatchObject({
        action: "visit.item_set",
        after: { itemId: mow!.id, done: null },
      });
    });
  });

  it("refuses a control character in a reason", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      await arrive(tx, managerJob, s.today, NOW);
      const [mow] = await itemsOf(tx, s.today);
      const error = await refusal(
        setItem(tx, managerJob, s.today, mow!.id, { done: false, reason: "a\u0007b" }, NOW),
      );
      expect(error).toBeInstanceOf(DomainError);
      expect((await itemsOf(tx, s.today))[0]!.done).toBeNull();
    });
  });

  it("arrives only at a planned job, never on a later day", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      await expectMessage(arrive(tx, managerJob, s.tomorrow, NOW), JOB_MESSAGES.jobLaterDay);
      await tx.visit.update({ where: { id: s.today }, data: { status: "SKIPPED" } });
      await expectMessage(arrive(tx, managerJob, s.today, NOW), JOB_MESSAGES.jobClosed);
      await tx.visit.update({ where: { id: s.today }, data: { status: "CANCELLED" } });
      await expectMessage(arrive(tx, s.crewJob, s.today, NOW), JOB_MESSAGES.jobClosed);
      expect((await visitRow(tx, s.today)).arrivedAt).toBeNull();

      // The office may record an arrival at a job of an earlier day.
      await arrive(tx, managerJob, s.yesterday, NOW);
      expect(await auditFor(tx, "visit", s.yesterday)).toEqual([
        { action: "visit.arrived", actorId: manager.id, after: { propertyId: s.propertyId } },
      ]);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("a job that was not done", () => {
  it("records a planned or started job as missed with the reason, once", async () => {
    await withRollback(async (tx) => {
      const started = new Date(Date.now() - 60_000);
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      const note = "ZZ E2E dog loose in the yard";
      await markNotDone(tx, field, s.today, { reason: "OTHER", note }, NOW);
      const row = await visitRow(tx, s.today);
      expect(row).toMatchObject({ status: "MISSED", notDoneReason: "OTHER", notDoneNote: note });

      await untouch(tx, s.today);
      await markNotDone(tx, field, s.today, { reason: "RAIN", note: null }, NOW);
      expect(await visitRow(tx, s.today)).toMatchObject({
        notDoneReason: "OTHER",
        updatedAt: UNTOUCHED,
      });
      await expectMessage(arrive(tx, field, s.today, NOW), JOB_MESSAGES.jobClosed);
      await expectMessage(
        completeVisit(tx, field, s.today, signedOff(), NOW),
        JOB_MESSAGES.jobClosed,
      );

      // Started first, then not done.
      const second = await makeVisit(tx, {
        propertyId: s.propertyId,
        teamId: s.teamA,
        date: TODAY,
      });
      await arrive(tx, s.crewJob, second, NOW);
      await markNotDone(tx, s.crewJob, second, { reason: "TRUCK", note: null }, NOW);
      expect((await visitRow(tx, second)).status).toBe("MISSED");

      expect(await auditFor(tx, "visit", s.today)).toEqual([
        {
          action: "visit.not_done",
          actorId: field.kind === "field" ? field.sessionId : null,
          after: { propertyId: s.propertyId, reason: "OTHER", fieldMemberId: s.member },
        },
      ]);
      expect(await allAuditText(tx, started)).not.toContain(note);
    });
  });
});

describe.skipIf(!dbTestsEnabled)(
  "a job changed by the office while the phone waits for the lock",
  () => {
    const toTeamB = (tx: Tx, s: SetUp) => () =>
      tx.visit.update({ where: { id: s.today }, data: { teamId: s.teamB } });
    const toTomorrow = (tx: Tx, s: SetUp) => () =>
      tx.visit.update({ where: { id: s.today }, data: { date: fromDateString(TOMORROW) } });

    it("refuses Arrived once the job was moved to another team or day, and writes nothing", async () => {
      await withRollback(async (tx) => {
        const s = await setUp(tx);
        const field = await handOver(tx, s);
        for (const [who, move] of [
          [field, toTeamB],
          [field, toTomorrow],
          [s.crewJob, toTeamB],
          [s.crewJob, toTomorrow],
        ] as const) {
          await expectNotFound(
            arrive(changedWhileLocking(tx, s.today, move(tx, s)), who, s.today, NOW),
          );
          const row = await tx.visit.findUniqueOrThrow({
            where: { id: s.today },
            select: { status: true, arrivedAt: true },
          });
          expect(row).toEqual({ status: "PLANNED", arrivedAt: null });
          await tx.visit.update({
            where: { id: s.today },
            data: { teamId: s.teamA, date: fromDateString(TODAY) },
          });
        }
        expect(await auditFor(tx, "visit", s.today)).toEqual([]);
      });
    });

    it("refuses Not done once the job was moved to another team or day, and writes nothing", async () => {
      await withRollback(async (tx) => {
        const s = await setUp(tx);
        const field = await handOver(tx, s);
        for (const move of [toTeamB, toTomorrow]) {
          await expectNotFound(
            markNotDone(
              changedWhileLocking(tx, s.today, move(tx, s)),
              field,
              s.today,
              { reason: "RAIN", note: null },
              NOW,
            ),
          );
          expect(await visitRow(tx, s.today)).toMatchObject({
            status: "PLANNED",
            notDoneReason: null,
          });
          await tx.visit.update({
            where: { id: s.today },
            data: { teamId: s.teamA, date: fromDateString(TODAY) },
          });
        }
      });
    });

    it("refuses a tick or a unit note once the hand-over was ended", async () => {
      await withRollback(async (tx) => {
        const s = await setUp(tx, { isComplex: true });
        const field = await handOver(tx, s);
        if (field.kind !== "field") throw new Error("expected a field actor");
        await workThrough(tx, field, s.today);
        const [mow] = await itemsOf(tx, s.today);
        const unit = await tx.propertyUnit.create({
          data: { propertyId: s.propertyId, label: "ZZ1" },
          select: { id: true },
        });
        const end = () => endFieldSession(tx, manager, field.sessionId, NOW);
        await expectNotFound(
          setItem(
            changedWhileLocking(tx, s.today, end),
            field,
            s.today,
            mow!.id,
            { done: false, reason: UNDONE_REASON },
            NOW,
          ),
        );
        expect((await itemsOf(tx, s.today))[0]!.done).toBe(true);
        const again = await handOver(tx, s);
        if (again.kind !== "field") throw new Error("expected a field actor");
        const endAgain = () => endFieldSession(tx, manager, again.sessionId, NOW);
        await expectNotFound(
          setUnitNote(
            changedWhileLocking(tx, s.today, endAgain),
            again,
            s.today,
            unit.id,
            UNIT_REASON,
            NOW,
          ),
        );
        expect(await tx.visitUnitNote.count({ where: { visitId: s.today } })).toBe(0);
      });
    });
  },
);

describe.skipIf(!dbTestsEnabled)("who may open and change which job", () => {
  it("keeps a handed-over phone to its own team's jobs of today", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      for (const visitId of [s.otherTeam, s.yesterday, s.tomorrow]) {
        await expectNotFound(getJob(tx, field, visitId, NOW));
        await expectNotFound(arrive(tx, field, visitId, NOW));
        await expectNotFound(markNotDone(tx, field, visitId, { reason: "RAIN", note: null }, NOW));
        await expectNotFound(addUnitOnSite(tx, field, visitId, "5", NOW));
        await expectNotFound(completeVisit(tx, field, visitId, signedOff(), NOW));
      }
      await expectNotFound(getJob(tx, field, randomUUID(), NOW));

      // An ended hand-over sees nothing at all, not even its day.
      await tx.fieldSession.updateMany({
        where: { teamId: s.teamA },
        data: { endedAt: NOW },
      });
      await expectNotFound(getDayList(tx, field, {}, NOW));
      await expectNotFound(getJob(tx, field, s.today, NOW));
    });
  });

  it("gives a crew account its own team's day of today only", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const day = await getDayList(tx, s.crewJob, {}, NOW);
      expect(day).toMatchObject({ teamName: "ZZ E2E Team Alpha", date: TODAY });
      expect(day.visits.map((v) => v.id)).toEqual([s.today]);
      expect((await getDayList(tx, s.crewJob, { teamId: s.teamA, date: TODAY }, NOW)).date).toBe(
        TODAY,
      );
      await expectNotFound(getDayList(tx, s.crewJob, { date: TOMORROW }, NOW));
      await expectNotFound(getDayList(tx, s.crewJob, { teamId: s.teamB }, NOW));
      await expectNotFound(getJob(tx, s.crewJob, s.otherTeam, NOW));
      await expectNotFound(arrive(tx, s.crewJob, s.tomorrow, NOW));

      const stranger = staffJob({ id: randomUUID(), role: "CREW" }, "ZZ E2E Nobody");
      await expectNotFound(getDayList(tx, stranger, {}, NOW));
      await expectNotFound(getJob(tx, stranger, s.today, NOW));
    });
  });

  it("lets the office open any team's day, which needs a team", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      await expectMessage(getDayList(tx, managerJob, {}, NOW), JOB_MESSAGES.chooseTeam);
      await expectMessage(
        getDayList(tx, managerJob, { teamId: "nope" }, NOW),
        JOB_MESSAGES.chooseTeam,
      );
      await expectMessage(
        getDayList(tx, managerJob, { teamId: randomUUID() }, NOW),
        JOB_MESSAGES.teamNotFound,
      );
      await expectMessage(
        getDayList(tx, managerJob, { teamId: s.teamA, date: "2099-02-30" }, NOW),
        "Choose a valid date.",
      );
      const later = await getDayList(tx, managerJob, { teamId: s.teamA, date: TOMORROW }, NOW);
      expect(later.visits.map((v) => v.id)).toEqual([s.tomorrow]);
      const earlier = await getDayList(
        tx,
        staffJob(owner, "ZZ E2E Owner"),
        { teamId: s.teamA, date: YESTERDAY },
        NOW,
      );
      expect(earlier.visits.map((v) => v.id)).toEqual([s.yesterday]);
      expect((await getJob(tx, managerJob, s.tomorrow, NOW)).status).toBe("PLANNED");
    });
  });

  it("refreshes the team's visits first and leaves out cancelled and skipped ones", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const property = await makeJobProperty(tx);
      await makeMonthlyAgreement(tx, property);
      await makeRound(tx, { propertyId: property.propertyId, teamId, items: ITEMS });
      const skipped = await makeVisit(tx, {
        propertyId: property.propertyId,
        teamId,
        date: TODAY,
        status: "SKIPPED",
        position: 2,
      });
      const cancelled = await makeVisit(tx, {
        propertyId: property.propertyId,
        teamId,
        date: TODAY,
        status: "CANCELLED",
      });
      expect(await tx.visit.count({ where: { teamId, source: "ROUND" } })).toBe(0);

      const day = await getDayList(tx, managerJob, { teamId }, NOW);
      expect(day.visits).toHaveLength(1);
      expect(day.visits[0]).toMatchObject({ status: "PLANNED", itemCount: 2 });
      expect(day.visits.map((v) => v.id)).not.toContain(skipped);
      expect(day.visits.map((v) => v.id)).not.toContain(cancelled);
      const made = await tx.visit.findMany({
        where: { teamId, source: "ROUND", date: fromDateString(TODAY) },
        select: { id: true },
      });
      expect(made.map((v) => v.id)).toEqual([day.visits[0]!.id]);
    });
  });

  it("shows a job without prices, contacts, quotes or money", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx, { isComplex: true });
      const archived = await tx.propertyUnit.create({
        data: { propertyId: s.propertyId, label: "9", archivedAt: new Date() },
        select: { id: true },
      });
      await tx.propertyUnit.create({
        data: { propertyId: s.propertyId, label: "10", archivedAt: new Date() },
      });
      await arrive(tx, s.crewJob, s.today, NOW);
      const photoId = await addPhoto(tx, s.today, "BEFORE", { unitId: archived.id });
      const job = await getJob(tx, s.crewJob, s.today, NOW);
      expect(Object.keys(job).sort()).toEqual(
        [
          "id",
          "date",
          "status",
          "teamName",
          "customerName",
          "propertyLabel",
          "address",
          "mapUrl",
          "accessNotes",
          "isComplex",
          "units",
          "items",
          "photos",
          "unitNotes",
          "arrivedAt",
          "completedAt",
          "note",
          "notDoneReason",
          "notDoneNote",
          "siteNoSignReason",
          "signOffs",
          "corrections",
          "locked",
        ].sort(),
      );
      expect(job.address).toBe("12 Made Up Street, Block B, Testville, Faketown, 0001");
      // An archived unit shows only while one of this job's photos uses it.
      expect(job.units).toEqual([{ id: archived.id, label: "9", archived: true }]);
      expect(job.photos).toEqual([
        { id: photoId, unitId: archived.id, phase: "BEFORE", state: "STORED" },
      ]);
      expect(job.items.map((i) => i.description)).toEqual(ITEMS);
      expect(JSON.stringify(job)).not.toMatch(/price|amount|cents|email|phone|quote|invoice/i);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("the order of the day", () => {
  /** A crew team with two houses, ready for two stops today. */
  async function crewDay(tx: Tx) {
    const teamId = await makeTeam(tx, { name: "ZZ E2E Team Order" });
    const staff = await makeStaff(tx);
    const member = await makeMember(tx, teamId, { staffUserId: staff.id });
    const a = await makeJobProperty(tx);
    const b = await makeJobProperty(tx);
    return {
      teamId,
      member,
      crewActor: staffJob({ id: staff.id, role: "CREW" }, STAFF_NAME),
      propertyA: a.propertyId,
      propertyB: b.propertyId,
    };
  }
  const stop = (tx: Tx, propertyId: string, teamId: string, position: number) =>
    makeVisit(tx, { propertyId, teamId, date: TODAY, status: "PLANNED", position });

  it("refuses to start a job before the one ahead of it is finished", async () => {
    await withRollback(async (tx) => {
      const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx);
      const first = await stop(tx, propertyA, teamId, 1);
      const second = await stop(tx, propertyB, teamId, 2);
      await expectMessage(arrive(tx, crewActor, second, NOW), JOB_MESSAGES.finishEarlierJob);
      expect((await visitRow(tx, second)).status).toBe("PLANNED");
      await markNotDone(tx, crewActor, first, { reason: "RAIN", note: null }, NOW);
      await arrive(tx, crewActor, second, NOW);
      expect((await visitRow(tx, second)).status).toBe("IN_PROGRESS");
      // Pressing Arrived again stays harmless.
      await arrive(tx, crewActor, second, LATER);
      expect((await visitRow(tx, second)).arrivedAt).toEqual(NOW);
    });
  });

  it("refuses Not done for a later planned job, but lets a started job be closed", async () => {
    await withRollback(async (tx) => {
      const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx);
      await stop(tx, propertyA, teamId, 1);
      const second = await stop(tx, propertyB, teamId, 2);
      await expectMessage(
        markNotDone(tx, crewActor, second, { reason: "RAIN", note: null }, NOW),
        JOB_MESSAGES.finishEarlierJob,
      );
      expect((await visitRow(tx, second)).status).toBe("PLANNED");
      // The office is not bound by the order.
      await markNotDone(tx, managerJob, second, { reason: "RAIN", note: null }, NOW);
      expect((await visitRow(tx, second)).status).toBe("MISSED");
    });
  });

  it("binds a handed-over phone too, and getJob says the job is locked", async () => {
    await withRollback(async (tx) => {
      const { crewActor, teamId, member, propertyA, propertyB } = await crewDay(tx);
      const first = await stop(tx, propertyA, teamId, 1);
      const second = await stop(tx, propertyB, teamId, 2);
      const { token } = await startFieldSession(tx, manager, { teamId, memberId: member }, NOW);
      const field = await resolveFieldSession(tx, token, NOW);
      if (!field) throw new Error("the hand-over did not resolve");
      await expectMessage(arrive(tx, field, second, NOW), JOB_MESSAGES.finishEarlierJob);
      expect((await getJob(tx, field, second, NOW)).locked).toBe(true);
      expect((await getJob(tx, crewActor, first, NOW)).locked).toBe(false);
      expect((await getJob(tx, managerJob, second, NOW)).locked).toBe(false);
      await tx.visit.update({ where: { id: first }, data: { status: "COMPLETED" } });
      expect((await getJob(tx, field, second, NOW)).locked).toBe(false);
    });
  });

  it("does not count skipped or cancelled visits as stops", async () => {
    await withRollback(async (tx) => {
      const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx);
      const first = await stop(tx, propertyA, teamId, 1);
      const second = await stop(tx, propertyB, teamId, 2);
      await tx.visit.update({ where: { id: first }, data: { status: "SKIPPED" } });
      await arrive(tx, crewActor, second, NOW);
      expect((await visitRow(tx, second)).status).toBe("IN_PROGRESS");
    });
  });

  it("does not bind the office", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyA, propertyB } = await crewDay(tx);
      await stop(tx, propertyA, teamId, 1);
      const second = await stop(tx, propertyB, teamId, 2);
      await arrive(tx, managerJob, second, NOW);
      expect((await visitRow(tx, second)).status).toBe("IN_PROGRESS");
    });
  });

  it("marks the list: the second stop is locked until the first is done", async () => {
    await withRollback(async (tx) => {
      const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx);
      await stop(tx, propertyA, teamId, 1);
      await stop(tx, propertyB, teamId, 2);
      const list = await getDayList(tx, crewActor, {}, NOW);
      expect(list.visits.map((v) => v.locked)).toEqual([false, true]);
      // The office sees the same day with nothing locked.
      const office = await getDayList(tx, managerJob, { teamId }, NOW);
      expect(office.visits.map((v) => v.locked)).toEqual([false, false]);
    });
  });

  it("names the next stop once the one before is finished, and not while a job is in progress", async () => {
    await withRollback(async (tx) => {
      const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx);
      const first = await stop(tx, propertyA, teamId, 1);
      const second = await stop(tx, propertyB, teamId, 2);
      expect((await getDayList(tx, crewActor, {}, NOW)).next?.visitId).toBe(first);
      await tx.visit.update({
        where: { id: first },
        data: { status: "IN_PROGRESS", arrivedAt: NOW },
        select: { id: true },
      });
      expect((await getDayList(tx, crewActor, {}, NOW)).next).toBeNull();
      await tx.visit.update({
        where: { id: first },
        data: { status: "COMPLETED", completedAt: NOW },
        select: { id: true },
      });
      const list = await getDayList(tx, crewActor, {}, NOW);
      expect(list.next?.visitId).toBe(second);
      expect(list.next?.how).toBeNull(); // the places are not in the plan: only the customer and the Map link
      expect(list.next?.jointNote).toBeNull();
      expect(list.next?.mapUrl).toContain("google.com/maps");
      // Nothing left to go to once the last stop is finished.
      await tx.visit.update({
        where: { id: second },
        data: { status: "MISSED" },
        select: { id: true },
      });
      expect((await getDayList(tx, crewActor, {}, NOW)).next).toBeNull();
    });
  });

  it("says how to get to the next stop from the one just finished", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx, ["Q", "R", "P"]);
      await tx.visit.update({
        where: { id: visitIds.Q! },
        data: { status: "COMPLETED", completedAt: PLAN_NOW },
        select: { id: true },
      });
      const list = await getDayList(tx, managerJob, { teamId, date: PLAN_DATE }, PLAN_NOW);
      expect(list.next?.visitId).toBe(visitIds.R);
      expect(list.next?.how).toBe("The bakkie collects you from here, planned about 08:40");
      // The first stop of the day has nothing before it, so no line on how to get there.
      await tx.visit.update({
        where: { id: visitIds.Q! },
        data: { status: "PLANNED", completedAt: null },
        select: { id: true },
      });
      expect(
        (await getDayList(tx, managerJob, { teamId, date: PLAN_DATE }, PLAN_NOW)).next?.how,
      ).toBeNull();
    });
  });

  it("shows another team's joint visit as the next stop, but without a way to open it", async () => {
    await withRollback(async (tx) => {
      const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx);
      const leadTeam = await makeTeam(tx, { name: "ZZ E2E Lead" });
      const jointVisit = await stop(tx, propertyA, leadTeam, 1);
      const roundId = await makeRound(tx, { propertyId: propertyA, teamId: leadTeam });
      await tx.round.update({
        where: { id: roundId },
        data: { allTeams: true },
        select: { id: true },
      });
      await tx.visitRound.create({
        data: { visitId: jointVisit, roundId, roundDate: fromDateString(TODAY) },
      });
      await stop(tx, propertyB, teamId, 2);
      const list = await getDayList(tx, crewActor, {}, NOW);
      expect(list.next).toMatchObject({
        visitId: null,
        jointNote: "All teams work here together. ZZ E2E Lead's phone records it.",
      });
    });
  });

  it("lists another team's joint visit, and an unfinished joint visit blocks the later stops", async () => {
    await withRollback(async (tx) => {
      const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx);
      const leadTeam = await makeTeam(tx, { name: "ZZ E2E Lead" });
      const jointVisit = await stop(tx, propertyA, leadTeam, 1);
      const roundId = await makeRound(tx, { propertyId: propertyA, teamId: leadTeam });
      await tx.round.update({
        where: { id: roundId },
        data: { allTeams: true },
        select: { id: true },
      });
      await tx.visitRound.create({
        data: { visitId: jointVisit, roundId, roundDate: fromDateString(TODAY) },
      });
      const own = await stop(tx, propertyB, teamId, 2);
      const list = await getDayList(tx, crewActor, {}, NOW);
      expect(list.visits.map((v) => [v.id, v.joint, v.locked])).toEqual([
        [jointVisit, "OTHER", false],
        [own, null, true],
      ]);
      expect(list.visits[0]).toMatchObject({ teamId: leadTeam, leadTeamName: "ZZ E2E Lead" });
      expect(list.visits[1]).toMatchObject({ teamId, leadTeamName: null });

      // This phone cannot open another team's joint visit, and the own stop waits for it.
      await expectNotFound(arrive(tx, crewActor, jointVisit, NOW));
      await expectNotFound(getJob(tx, crewActor, jointVisit, NOW));
      await expectMessage(arrive(tx, crewActor, own, NOW), JOB_MESSAGES.finishEarlierJob);

      await tx.visit.update({
        where: { id: jointVisit },
        data: { status: "COMPLETED" },
        select: { id: true },
      });
      const later = await getDayList(tx, crewActor, {}, NOW);
      expect(later.visits.map((v) => v.locked)).toEqual([false, false]);
      await arrive(tx, crewActor, own, NOW);
      expect((await visitRow(tx, own)).status).toBe("IN_PROGRESS");

      // The lead team sees its own joint visit as LEAD.
      const lead = await getDayList(tx, managerJob, { teamId: leadTeam }, NOW);
      expect(lead.visits.map((v) => [v.id, v.joint])).toEqual([[jointVisit, "LEAD"]]);
    });
  });
});
