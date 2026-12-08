import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { formatCustomerNumber } from "../customers/number";
import { anonymiseCustomer, exportCustomerData } from "../customers/privacy";
import type { Prisma } from "../generated/prisma/client";
import { addDays, fromDateString, todaySA } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { ANONYMISED_WORK, scrubJobsForAnonymise } from "./anonymise";
import type { PhotoPhaseValue } from "./labels";
import { createReportLink } from "./links";
import { photoKeys } from "./storage";
import { lockPhotoKeys } from "./store";
import { makeJobProperty, makeTeam, makeVisit, manager, owner, tag } from "./test-helpers";

// Made-up data only, inside a transaction that is always rolled back.

type Tx = Prisma.TransactionClient;

/** Every table Module 6 added. Searched whole, row by row as text, for the made-up values. */
const JOB_TABLES = [
  "teams",
  "team_members",
  "property_units",
  "rounds",
  "round_items",
  "visits",
  "visit_rounds",
  "visit_items",
  "visit_photos",
  "visit_unit_notes",
  "visit_sign_offs",
  "visit_corrections",
  "report_links",
  "field_sessions",
  "storage_deletions",
  "job_settings",
] as const;

const SIGNATURE = [Array.from({ length: 8 }, (_, i) => [10 + i * 10, 20 + i * 5])];
const sha = (token: string) => createHash("sha256").update(token).digest("hex");

/** Each of `values` that some row of the job tables holds (as text), as "table:value". One query per table. */
async function heldIn(tx: Tx, values: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  for (const table of JOB_TABLES) {
    const rows = await tx.$queryRawUnsafe<{ v: string }[]>(
      `select v from unnest($1::text[]) v
        where exists (select 1 from "${table}" t where row_to_json(t)::text like '%' || v || '%')`,
      values,
    );
    found.push(...rows.map((r) => `${table}:${r.v}`));
  }
  return found;
}

/** The values none of the job tables holds. */
async function missingFrom(tx: Tx, values: readonly string[]): Promise<string[]> {
  const held = new Set((await heldIn(tx, values)).map((f) => f.slice(f.indexOf(":") + 1)));
  return values.filter((v) => !held.has(v));
}

async function addPhoto(tx: Tx, visitId: string, phase: PhotoPhaseValue, unitId: string | null) {
  const photo = await tx.visitPhoto.create({
    data: {
      id: randomUUID(),
      visitId,
      unitId,
      phase,
      state: "STORED",
      byteSize: 200_000,
      thumbSize: 20_000,
      width: 1600,
      height: 1200,
    },
    select: { id: true, visitId: true },
  });
  return photo;
}

/**
 * A complex customer with every kind of job record, each typed value a made-up string: a running and an ended
 * round, a completed job (note, items, unit note, sign-offs, correction, photos, a report link), a missed job
 * (staff note, not-done photo), and two future unstarted visits.
 */
async function makeJobHistory(tx: Tx) {
  const t = () => `ZZ${tag()}`;
  const s = {
    roundName: t(),
    endedRoundName: t(),
    roundItem: t(),
    unitA: t(),
    unitB: t(),
    note: t(),
    notDoneNote: t(),
    item: t(),
    undoneReason: t(),
    unitNote: t(),
    teamSigner: t(),
    siteSigner: t(),
    correction: t(),
    futureItem: t(),
  };
  const team = await makeTeam(tx);
  const { customerId, propertyId } = await makeJobProperty(tx, { isComplex: true });
  const unitA = await tx.propertyUnit.create({
    data: { propertyId, label: s.unitA },
    select: { id: true },
  });
  const unitB = await tx.propertyUnit.create({
    data: { propertyId, label: s.unitB, archivedAt: new Date("2098-01-01T00:00:00Z") },
    select: { id: true },
  });
  const round = await tx.round.create({
    data: {
      propertyId,
      teamId: team,
      name: s.roundName,
      frequency: "WEEKLY",
      startDate: fromDateString("2026-01-05"),
      createdById: randomUUID(),
      items: { create: [{ sortOrder: 1, description: s.roundItem }] },
    },
    select: { id: true },
  });
  const endedAt = new Date("2026-02-01T00:00:00Z");
  const ended = await tx.round.create({
    data: {
      propertyId,
      teamId: team,
      name: s.endedRoundName,
      frequency: "MONTHLY",
      startDate: fromDateString("2026-01-05"),
      createdById: randomUUID(),
      endedAt,
    },
    select: { id: true },
  });

  const arrivedAt = new Date("2026-03-02T08:00:00Z");
  const completedAt = new Date("2026-03-02T09:30:00Z");
  const done = await makeVisit(tx, {
    propertyId,
    teamId: team,
    date: "2026-03-02",
    source: "ROUND",
    items: [s.item, s.item],
  });
  await tx.visitRound.create({
    data: { visitId: done, roundId: round.id, roundDate: fromDateString("2026-03-02") },
  });
  await tx.visit.update({
    where: { id: done },
    data: { status: "COMPLETED", arrivedAt, completedAt, note: s.note, siteNoSignReason: null },
    select: { id: true },
  });
  const items = await tx.visitItem.findMany({
    where: { visitId: done },
    orderBy: { sortOrder: "asc" },
    select: { id: true },
  });
  await tx.visitItem.update({ where: { id: items[0]!.id }, data: { done: true } });
  await tx.visitItem.update({
    where: { id: items[1]!.id },
    data: { done: false, undoneReason: s.undoneReason },
  });
  const photos = [
    await addPhoto(tx, done, "BEFORE", null),
    await addPhoto(tx, done, "AFTER", unitA.id),
    await addPhoto(tx, done, "BEFORE", unitB.id),
  ];
  await tx.visitUnitNote.create({ data: { visitId: done, unitId: unitA.id, reason: s.unitNote } });
  await tx.visitSignOff.createMany({
    data: [
      { visitId: done, kind: "TEAM", name: s.teamSigner, strokes: SIGNATURE },
      { visitId: done, kind: "SITE", name: s.siteSigner, strokes: SIGNATURE },
    ],
  });
  await tx.visitCorrection.create({
    data: { visitId: done, text: s.correction, createdById: manager.id },
  });
  const link = await createReportLink(tx, manager, done);

  const missed = await makeVisit(tx, {
    propertyId,
    teamId: team,
    date: "2026-03-09",
    items: [s.item],
  });
  await tx.visit.update({
    where: { id: missed },
    data: { status: "MISSED", notDoneReason: "RAIN", notDoneNote: s.notDoneNote },
    select: { id: true },
  });
  photos.push(await addPhoto(tx, missed, "NOT_DONE", null));

  const today = todaySA();
  const futureRound = await makeVisit(tx, {
    propertyId,
    teamId: team,
    date: addDays(today, 3),
    source: "ROUND",
    items: [s.futureItem],
  });
  await tx.visitRound.create({
    data: { visitId: futureRound, roundId: round.id, roundDate: fromDateString(addDays(today, 3)) },
  });
  const futureSkipped = await makeVisit(tx, {
    propertyId,
    teamId: team,
    date: addDays(today, 10),
    status: "SKIPPED",
    items: [s.futureItem],
  });
  const { number } = await tx.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { number: true },
  });
  return {
    s,
    team,
    customerId,
    number,
    propertyId,
    units: [unitA.id, unitB.id],
    rounds: { running: round.id, ended: ended.id, endedAt },
    visits: { done, missed, futureRound, futureSkipped },
    dates: { arrivedAt, completedAt },
    photos,
    token: link.token,
  };
}

/** Everything the job tables hold for one property, for comparing before and after a repeat. */
async function snapshot(tx: Tx, propertyId: string) {
  return {
    units: await tx.propertyUnit.findMany({ where: { propertyId }, orderBy: { id: "asc" } }),
    rounds: await tx.round.findMany({
      where: { propertyId },
      orderBy: { id: "asc" },
      omit: { updatedAt: true },
      include: { items: { orderBy: { id: "asc" } } },
    }),
    visits: await tx.visit.findMany({
      where: { propertyId },
      orderBy: { id: "asc" },
      omit: { updatedAt: true },
      include: {
        items: { orderBy: { id: "asc" } },
        rounds: { orderBy: { id: "asc" } },
        photos: true,
        unitNotes: true,
        signOffs: true,
        corrections: true,
        reportLinks: true,
      },
    }),
    deletions: await tx.storageDeletion.count(),
  };
}

describe.skipIf(!dbTestsEnabled)("anonymise and export with jobs", () => {
  it("removes every made-up value from the job tables and keeps dates, times and statuses", async () => {
    await withRollback(async (tx) => {
      const h = await makeJobHistory(tx);
      const other = await makeJobHistory(tx);
      const mine = [...Object.values(h.s), sha(h.token)];
      expect(await missingFrom(tx, mine)).toEqual([]);
      // More past jobs: one with no photos or signatures, one with a signature only, and one whose media was
      // already marked removed (it keeps that date).
      const past = (date: string) =>
        makeVisit(tx, { propertyId: h.propertyId, teamId: h.team, date, status: "COMPLETED" });
      const plain = await past("2026-03-20");
      const signedOnly = await past("2026-03-23");
      await tx.visitSignOff.create({
        data: { visitId: signedOnly, kind: "TEAM", name: "ZZ E2E Signer", strokes: SIGNATURE },
      });
      const marked = await past("2026-03-26");
      const markedAt = new Date("2026-04-01T00:00:00Z");
      await addPhoto(tx, marked, "BEFORE", null);
      await tx.visit.update({
        where: { id: marked },
        data: { mediaRemovedAt: markedAt },
        select: { id: true },
      });

      const before = Date.now();
      await anonymiseCustomer(tx, owner, h.customerId, formatCustomerNumber(h.number));

      // The visits whose photos or signatures went say so; one with none stays as it was.
      const removedAt = async (id: string) =>
        (await tx.visit.findUniqueOrThrow({ where: { id }, select: { mediaRemovedAt: true } }))
          .mediaRemovedAt;
      for (const id of [h.visits.done, h.visits.missed, signedOnly]) {
        expect((await removedAt(id))?.getTime(), id).toBeGreaterThanOrEqual(before);
      }
      expect(await removedAt(plain)).toBeNull();
      expect(await removedAt(marked)).toEqual(markedAt);

      expect(await heldIn(tx, mine)).toEqual([]);
      // Another customer's job records are untouched.
      expect(await missingFrom(tx, [...Object.values(other.s), sha(other.token)])).toEqual([]);

      // Rounds ended (an ended one keeps its date), named "Anonymised work", their lines too.
      const rounds = await tx.round.findMany({
        where: { propertyId: h.propertyId },
        include: { items: true },
      });
      expect(rounds.map((r) => r.name)).toEqual([ANONYMISED_WORK, ANONYMISED_WORK]);
      expect(rounds.flatMap((r) => r.items.map((i) => i.description))).toEqual([ANONYMISED_WORK]);
      const running = rounds.find((r) => r.id === h.rounds.running);
      expect(running?.endedAt?.getTime()).toBeGreaterThanOrEqual(before);
      expect(rounds.find((r) => r.id === h.rounds.ended)?.endedAt).toEqual(h.rounds.endedAt);

      // The future unstarted visits are gone; the past ones keep their dates, times and statuses.
      const visits = await tx.visit.findMany({
        where: { propertyId: h.propertyId },
        orderBy: { date: "asc" },
        include: { items: { orderBy: { sortOrder: "asc" } } },
      });
      expect(visits.map((v) => v.id)).toEqual([
        h.visits.done,
        h.visits.missed,
        plain,
        signedOnly,
        marked,
      ]);
      expect(visits[0]).toMatchObject({
        status: "COMPLETED",
        date: fromDateString("2026-03-02"),
        arrivedAt: h.dates.arrivedAt,
        completedAt: h.dates.completedAt,
        note: null,
        notDoneNote: null,
      });
      expect(visits[1]).toMatchObject({
        status: "MISSED",
        notDoneReason: "RAIN",
        notDoneNote: null,
      });
      expect(visits[0]?.items.map((i) => [i.description, i.done, i.undoneReason])).toEqual([
        [ANONYMISED_WORK, true, null],
        [ANONYMISED_WORK, false, null],
      ]);
      expect(
        await tx.visitRound.count({ where: { visitId: h.visits.done, roundId: h.rounds.running } }),
      ).toBe(1);

      // Photos, signatures, typed names, unit notes, corrections and links are deleted.
      const ids = [h.visits.done, h.visits.missed, signedOnly, marked];
      expect(await tx.visitPhoto.count({ where: { visitId: { in: ids } } })).toBe(0);
      expect(await tx.visitSignOff.count({ where: { visitId: { in: ids } } })).toBe(0);
      expect(await tx.visitUnitNote.count({ where: { visitId: { in: ids } } })).toBe(0);
      expect(await tx.visitCorrection.count({ where: { visitId: { in: ids } } })).toBe(0);
      expect(await tx.reportLink.count({ where: { visitId: { in: ids } } })).toBe(0);
      // Their files are queued for deletion (never deleted inline).
      const keys = h.photos.flatMap((p) => Object.values(photoKeys(p.visitId, p.id)));
      expect(await tx.storageDeletion.count({ where: { objectKey: { in: keys } } })).toBe(
        keys.length,
      );

      // Units: a unique "Unit <short id>", archived (an archived one keeps its date).
      const units = await tx.propertyUnit.findMany({ where: { propertyId: h.propertyId } });
      expect(units).toHaveLength(2);
      for (const unit of units) {
        expect(unit.label).toBe(`Unit ${unit.id.replaceAll("-", "").slice(0, 12)}`);
        expect(unit.label.length).toBeLessThanOrEqual(20);
        expect(unit.archivedAt).not.toBeNull();
      }
      expect(units.find((u) => u.id === h.units[1])?.archivedAt).toEqual(
        new Date("2098-01-01T00:00:00Z"),
      );
    });
  });

  it("anonymises a customer with 300 photos in about the time of one with none", async () => {
    await withRollback(async (tx) => {
      /** A customer with 30 completed visits and `perVisit` stored photos on each, written directly. */
      const customerWithPhotos = async (perVisit: number) => {
        const team = await makeTeam(tx);
        const { customerId, propertyId } = await makeJobProperty(tx);
        const visitIds: string[] = [];
        for (let day = 1; day <= 30; day += 1) {
          visitIds.push(
            await makeVisit(tx, {
              propertyId,
              teamId: team,
              date: `2026-01-${String(day).padStart(2, "0")}`,
              status: "COMPLETED",
            }),
          );
        }
        const photos = visitIds.flatMap((visitId) =>
          Array.from({ length: perVisit }, (_, i) => ({
            id: randomUUID(),
            visitId,
            phase: i % 2 === 0 ? ("BEFORE" as const) : ("AFTER" as const),
            state: "STORED" as const,
            byteSize: 200_000,
            thumbSize: 20_000,
            width: 1600,
            height: 1200,
          })),
        );
        if (photos.length > 0) await tx.visitPhoto.createMany({ data: photos });
        const { number } = await tx.customer.findUniqueOrThrow({
          where: { id: customerId },
          select: { number: true },
        });
        return { customerId, number, visitIds, photos };
      };
      const timed = async (c: { customerId: string; number: number }) => {
        const started = Date.now();
        await anonymiseCustomer(tx, owner, c.customerId, formatCustomerNumber(c.number));
        return Date.now() - started;
      };

      // One round trip to this database, on average (the test database may be far away; in production it
      // is a few milliseconds).
      const tripStart = Date.now();
      for (let i = 0; i < 10; i += 1) await tx.$executeRaw`select 1`;
      const trip = (Date.now() - tripStart) / 10;

      const none = await timed(await customerWithPhotos(0));
      const many = await customerWithPhotos(10);
      expect(many.photos).toHaveLength(300);
      const withPhotos = await timed(many);
      // The photos add a handful of statements, not one per file: one lock per key (600 keys) would add
      // 600 round trips. And the whole anonymise is a fixed number of round trips (about 50), well inside
      // the 15 second default when a round trip takes a few milliseconds.
      expect(withPhotos - none).toBeLessThan(40 * trip + 1_000);
      expect(withPhotos).toBeLessThan(120 * trip + 2_000);

      expect(await tx.visitPhoto.count({ where: { visitId: { in: many.visitIds } } })).toBe(0);
      const keys = many.photos.flatMap((p) => Object.values(photoKeys(p.visitId, p.id)));
      expect(await tx.storageDeletion.count({ where: { objectKey: { in: keys } } })).toBe(600);
      expect(
        await tx.visit.count({
          where: { id: { in: many.visitIds }, mediaRemovedAt: { not: null } },
        }),
      ).toBe(30);
    });
  });

  it("holds one advisory lock per photo key after one batched call", async () => {
    await withRollback(async (tx) => {
      const keys = Array.from({ length: 50 }, () => `visits/${randomUUID()}/${randomUUID()}.jpg`);
      await lockPhotoKeys(tx, [...keys, ...keys.slice(0, 5)]);
      const rows = await tx.$queryRaw<{ n: number }[]>`
        select count(*)::int as n from pg_locks
         where locktype = 'advisory' and pid = pg_backend_pid() and granted`;
      expect(rows[0]?.n).toBe(50);
    });
  });

  it("can run again and changes nothing the second time", async () => {
    await withRollback(async (tx) => {
      const h = await makeJobHistory(tx);
      await scrubJobsForAnonymise(tx, h.customerId);
      const first = await snapshot(tx, h.propertyId);
      await scrubJobsForAnonymise(tx, h.customerId);
      expect(await snapshot(tx, h.propertyId)).toEqual(first);
    });
  });

  it("does nothing for a customer with no job records", async () => {
    await withRollback(async (tx) => {
      const { customerId, propertyId } = await makeJobProperty(tx);
      const deletions = await tx.storageDeletion.count();
      await scrubJobsForAnonymise(tx, customerId);
      expect(await tx.storageDeletion.count()).toBe(deletions);
      expect(await tx.visit.count({ where: { propertyId } })).toBe(0);
    });
  });

  it("exports the visits with their work done and the number of report links, nothing else", async () => {
    await withRollback(async (tx) => {
      const h = await makeJobHistory(tx);
      const data = await exportCustomerData(tx, owner, h.customerId);
      expect(data.jobReportLinks).toBe(1);
      expect(data.visits).toEqual([
        {
          propertyId: h.propertyId,
          date: "2026-03-02",
          status: "COMPLETED",
          arrivedAt: h.dates.arrivedAt,
          completedAt: h.dates.completedAt,
          workDone: [h.s.item],
        },
        {
          propertyId: h.propertyId,
          date: "2026-03-09",
          status: "MISSED",
          arrivedAt: null,
          completedAt: null,
          workDone: [],
        },
        expect.objectContaining({ date: addDays(todaySA(), 3), status: "PLANNED", workDone: [] }),
        expect.objectContaining({ date: addDays(todaySA(), 10), status: "SKIPPED", workDone: [] }),
      ]);
      const text = JSON.stringify(data);
      for (const secret of [
        h.token,
        sha(h.token),
        h.s.teamSigner,
        h.s.siteSigner,
        ...h.photos.map((p) => p.id),
      ]) {
        expect(text).not.toContain(secret);
      }
      expect(text).not.toContain("strokes");
    });
  });
});
