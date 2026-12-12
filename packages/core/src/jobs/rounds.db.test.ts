import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { auditFor, makeAcceptedQuote, optionalLine, serviceLine } from "../invoices/test-helpers";
import { fromDateString, toDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { createRound, endRound, getRoundFormOptions, listRounds, updateRound } from "./rounds";
import type { RoundInput } from "./schemas";
import { JOB_MESSAGES } from "./store";
import {
  crew,
  makeJobProperty,
  makeMonthlyAgreement,
  makeTeam,
  manager,
  owner,
  tag,
  UNTOUCHED,
} from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** 10:00 on Monday 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
const MONDAYS = ["2099-06-15", "2099-06-22", "2099-06-29", "2099-07-06"];
const TUESDAYS = ["2099-06-16", "2099-06-23", "2099-06-30", "2099-07-07"];

const input = (teamId: string, over: Partial<RoundInput> = {}): RoundInput => ({
  name: `ZZ E2E Round ${tag()}`,
  teamId,
  frequency: "WEEKLY",
  startDate: "2099-06-15",
  dayPosition: 1,
  items: ["ZZ E2E Mow", "ZZ E2E Edge"],
  ...over,
});

async function setUp(tx: Tx) {
  const teamId = await makeTeam(tx);
  const property = await makeJobProperty(tx);
  const { quoteId } = await makeMonthlyAgreement(tx, property);
  return { ...property, teamId, quoteId };
}

const create = (tx: Tx, propertyId: string, data: RoundInput) =>
  createRound(tx, manager, propertyId, data, NOW);
const update = (tx: Tx, roundId: string, data: RoundInput) =>
  updateRound(tx, manager, roundId, data, NOW);

async function visitsOf(tx: Tx, propertyId: string) {
  const rows = await tx.visit.findMany({
    where: { propertyId },
    orderBy: [{ date: "asc" }, { teamId: "asc" }, { id: "asc" }],
    include: { items: { orderBy: { sortOrder: "asc" } }, rounds: true },
  });
  return rows.map((visit) => ({
    id: visit.id,
    date: toDateString(visit.date),
    teamId: visit.teamId,
    status: visit.status,
    adjusted: visit.adjusted,
    position: visit.position,
    work: visit.items.map((item) => item.description),
    roundIds: visit.rounds.map((link) => link.roundId).sort(),
  }));
}

const datesOf = async (tx: Tx, propertyId: string) =>
  (await visitsOf(tx, propertyId)).map((visit) => visit.date);

async function visitOn(tx: Tx, propertyId: string, date: string) {
  const found = (await visitsOf(tx, propertyId)).filter((visit) => visit.date === date);
  expect(found, date).toHaveLength(1);
  return found[0]!;
}

const setVisit = (tx: Tx, id: string, data: Prisma.VisitUncheckedUpdateInput) =>
  tx.visit.update({ where: { id }, data });

const setCustomer = (tx: Tx, id: string, data: Prisma.CustomerUncheckedUpdateInput) =>
  tx.customer.update({ where: { id }, data });

const roundRow = (tx: Tx, id: string) =>
  tx.round.findUniqueOrThrow({
    where: { id },
    include: { items: { orderBy: { sortOrder: "asc" } } },
  });

/** Makes the "last changed" times old, so a test can tell whether anything is written afterwards. */
async function age(tx: Tx, ids: { customerId: string; teamId: string; roundId: string }) {
  await setCustomer(tx, ids.customerId, { updatedAt: UNTOUCHED });
  await tx.team.update({ where: { id: ids.teamId }, data: { updatedAt: UNTOUCHED } });
  await tx.round.update({ where: { id: ids.roundId }, data: { updatedAt: UNTOUCHED } });
}

async function addScope(tx: Tx, quoteId: string, names: [string, boolean][]) {
  for (const [index, [name, included]] of names.entries()) {
    const service = await tx.service.create({
      data: { name, description: "ZZ E2E", sortOrder: 9000 + index },
    });
    await tx.quoteScopeItem.create({
      data: {
        quoteId,
        serviceId: service.id,
        sortOrder: index + 1,
        included,
        name,
        description: "ZZ E2E",
        kind: "CORE",
      },
    });
  }
}

describe.skipIf(!dbTestsEnabled)("rounds", () => {
  it("are for the owner and managers only", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const { id } = await create(tx, s.propertyId, input(s.teamId));
      for (const attempt of [
        () => getRoundFormOptions(tx, crew, s.propertyId),
        () => listRounds(tx, crew),
        () => createRound(tx, crew, s.propertyId, input(s.teamId), NOW),
        () => updateRound(tx, crew, id, input(s.teamId), NOW),
        () => endRound(tx, crew, id, NOW),
      ]) {
        await expect(attempt()).rejects.toBeInstanceOf(ForbiddenError);
      }
      expect(await tx.round.count({ where: { propertyId: s.propertyId } })).toBe(1);
      expect((await roundRow(tx, id)).endedAt).toBeNull();
      await endRound(tx, owner, id, NOW);
      expect((await roundRow(tx, id)).endedAt).toEqual(NOW);
    });
  });

  it("offer the agreed work and the property's usual day for a new round", async () => {
    await withRollback(async (tx) => {
      const property = await makeJobProperty(tx);
      const long = "x".repeat(250);
      const { quoteId } = await makeAcceptedQuote(tx, {
        ...property,
        startDate: "2099-01-01",
        lines: [
          serviceLine(115000, "ZZ Weekly care"),
          serviceLine(1000, "ZZ Lawns"),
          optionalLine(5000, true, "ZZ Weeds"),
          optionalLine(5000, false, "ZZ Not chosen"),
          { ...serviceLine(7000, "ZZ Once"), billing: "ONCE_OFF", frequency: null },
          serviceLine(2000, long),
        ],
      });
      await addScope(tx, quoteId, [
        ["ZZ Lawns", true],
        ["ZZ Left out", false],
        ["ZZ Beds", true],
      ]);
      await tx.property.update({
        where: { id: property.propertyId },
        data: { frequency: "FORTNIGHTLY", preferredDay: "Wednesday" },
      });

      expect(await getRoundFormOptions(tx, manager, property.propertyId, NOW)).toEqual({
        eligible: true,
        reasonText: null,
        scopeChoices: ["ZZ Lawns", "ZZ Beds", "ZZ Weekly care", "ZZ Weeds", "x".repeat(200)],
        suggestedFrequency: "FORTNIGHTLY",
        suggestedStartDate: "2099-06-17",
      });

      // An agreement that has not started yet: the first such day from its start.
      await tx.quote.update({
        where: { id: quoteId },
        data: { acceptedStartDate: fromDateString("2099-07-02") },
      });
      expect(await getRoundFormOptions(tx, manager, property.propertyId, NOW)).toMatchObject({
        suggestedStartDate: "2099-07-08",
      });

      await tx.property.update({
        where: { id: property.propertyId },
        data: { frequency: "ONCE_OFF" },
      });
      expect(await getRoundFormOptions(tx, manager, property.propertyId, NOW)).toMatchObject({
        suggestedFrequency: null,
        suggestedStartDate: null,
      });

      await tx.property.update({
        where: { id: property.propertyId },
        data: { frequency: null, preferredDay: null },
      });
      expect(await getRoundFormOptions(tx, manager, property.propertyId, NOW)).toMatchObject({
        suggestedFrequency: null,
        suggestedStartDate: null,
      });
    });
  });

  it("refuse an ineligible property with the reason, and write nothing", async () => {
    await withRollback(async (tx) => {
      type Property = Awaited<ReturnType<typeof setUp>>;
      const cases: [string, (p: Property) => Promise<unknown>][] = [
        [JOB_MESSAGES.customerPaused, (p) => setCustomer(tx, p.customerId, { status: "PAUSED" })],
        [JOB_MESSAGES.customerLead, (p) => setCustomer(tx, p.customerId, { status: "LEAD" })],
        [
          JOB_MESSAGES.customerArchived,
          (p) => setCustomer(tx, p.customerId, { status: "ARCHIVED" }),
        ],
        [
          JOB_MESSAGES.customerAnonymised,
          (p) => setCustomer(tx, p.customerId, { anonymisedAt: NOW }),
        ],
        [
          JOB_MESSAGES.propertyArchived,
          (p) => tx.property.update({ where: { id: p.propertyId }, data: { archivedAt: NOW } }),
        ],
        [
          JOB_MESSAGES.noMonthlyAgreement,
          (p) => tx.quote.update({ where: { id: p.quoteId }, data: { agreementEndedAt: NOW } }),
        ],
      ];
      for (const [reason, spoil] of cases) {
        const s = await setUp(tx);
        await spoil(s);
        await setCustomer(tx, s.customerId, { updatedAt: UNTOUCHED });
        expect(await getRoundFormOptions(tx, manager, s.propertyId, NOW)).toMatchObject({
          eligible: false,
          reasonText: reason,
        });
        await expect(create(tx, s.propertyId, input(s.teamId))).rejects.toThrow(reason);
        expect(await tx.round.count({ where: { propertyId: s.propertyId } }), reason).toBe(0);
        expect(
          (await tx.customer.findUniqueOrThrow({ where: { id: s.customerId } })).updatedAt,
        ).toEqual(UNTOUCHED);
      }
    });
  });

  it("refuse an unknown property or round, an unusable team and bad values", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const archived = await makeTeam(tx, { archived: true });
      await expect(create(tx, randomUUID(), input(s.teamId))).rejects.toThrow(
        JOB_MESSAGES.propertyNotFound,
      );
      await expect(getRoundFormOptions(tx, manager, randomUUID())).rejects.toThrow(
        JOB_MESSAGES.propertyNotFound,
      );
      await expect(create(tx, s.propertyId, input(archived))).rejects.toThrow(
        JOB_MESSAGES.teamArchived,
      );
      await expect(create(tx, s.propertyId, input(randomUUID()))).rejects.toThrow(
        JOB_MESSAGES.teamNotFound,
      );
      await expect(create(tx, s.propertyId, input(s.teamId, { items: [] }))).rejects.toThrow(
        "Add at least one line of work.",
      );
      await expect(
        create(tx, s.propertyId, input(s.teamId, { startDate: "2090-01-01" })),
      ).rejects.toBeInstanceOf(DomainError);
      expect(await tx.round.count({ where: { propertyId: s.propertyId } })).toBe(0);

      const { id } = await create(tx, s.propertyId, input(s.teamId));
      await expect(update(tx, randomUUID(), input(s.teamId))).rejects.toThrow(
        JOB_MESSAGES.roundNotFound,
      );
      await expect(endRound(tx, manager, randomUUID(), NOW)).rejects.toThrow(
        JOB_MESSAGES.roundNotFound,
      );
      await expect(update(tx, id, input(archived))).rejects.toThrow(JOB_MESSAGES.teamArchived);
      expect((await roundRow(tx, id)).teamId).toBe(s.teamId);
    });
  });

  it("are made with their work and their visits, and audited with ids only", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const data = input(s.teamId, { dayPosition: 4 });
      const { id } = await create(tx, s.propertyId, data);

      const round = await roundRow(tx, id);
      expect(round).toMatchObject({
        propertyId: s.propertyId,
        teamId: s.teamId,
        name: data.name,
        frequency: "WEEKLY",
        dayPosition: 4,
        endedAt: null,
        createdById: manager.id,
      });
      expect(toDateString(round.startDate)).toBe("2099-06-15");
      expect(round.items.map((i) => [i.sortOrder, i.description])).toEqual([
        [1, "ZZ E2E Mow"],
        [2, "ZZ E2E Edge"],
      ]);
      const visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => v.date)).toEqual(MONDAYS);
      expect(visits[0]).toMatchObject({ position: 4, work: data.items, roundIds: [id] });
      // The team was locked (touched) before anything was given to it.
      expect(
        (await tx.team.findUniqueOrThrow({ where: { id: s.teamId } })).updatedAt.getTime(),
      ).toBeGreaterThan(UNTOUCHED.getTime());
      expect(await auditFor(tx, "round", id)).toEqual([
        {
          action: "round.created",
          after: { propertyId: s.propertyId, teamId: s.teamId },
          actorId: manager.id,
        },
      ]);
    });
  });

  it("share a visit on a date they have in common, for the same team only", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const otherTeam = await makeTeam(tx);
      await create(tx, s.propertyId, input(s.teamId, { items: ["ZZ One"] }));
      await create(tx, s.propertyId, input(s.teamId, { items: ["ZZ Two"] }));
      let visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => v.work)).toEqual(MONDAYS.map(() => ["ZZ One", "ZZ Two"]));

      await create(tx, s.propertyId, input(otherTeam, { items: ["ZZ Three"] }));
      visits = await visitsOf(tx, s.propertyId);
      expect(visits).toHaveLength(8);
      expect(visits.filter((v) => v.teamId === otherTeam).map((v) => v.work)).toEqual(
        MONDAYS.map(() => ["ZZ Three"]),
      );
    });
  });

  it("are listed as running, dormant or ended, with a plain reason", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const data = input(s.teamId, { name: "ZZ E2E A running" });
      const running = await create(tx, s.propertyId, data);
      const ended = await create(tx, s.propertyId, input(s.teamId, { name: "ZZ E2E B ended" }));
      await endRound(tx, manager, ended.id, NOW);
      const paused = await setUp(tx);
      const dormant = await create(tx, paused.propertyId, input(paused.teamId));
      await setCustomer(tx, paused.customerId, { status: "PAUSED" });

      const list = await listRounds(tx, manager, { propertyId: s.propertyId });
      expect(list.map((r) => [r.id, r.state, r.reasonText])).toEqual([
        [running.id, "RUNNING", null],
        [ended.id, "ENDED", JOB_MESSAGES.roundEnded],
      ]);
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: s.customerId } });
      const team = await tx.team.findUniqueOrThrow({ where: { id: s.teamId } });
      expect(list[0]).toMatchObject({
        propertyId: s.propertyId,
        customerId: s.customerId,
        customerName: customer.displayName,
        teamId: s.teamId,
        teamName: team.name,
        name: data.name,
        frequency: "WEEKLY",
        startDate: "2099-06-15",
        dayPosition: 1,
        items: data.items,
        endedAt: null,
      });
      expect(list[0]?.propertyLabel).toMatch(/^Site /);

      const all = await listRounds(tx, owner);
      expect(all.find((r) => r.id === dormant.id)).toMatchObject({
        state: "DORMANT",
        reasonText: JOB_MESSAGES.customerPaused,
      });
      expect(all.map((r) => r.id)).toContain(running.id);
    });
  });

  it("are rebuilt on their visits when edited", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const { id } = await create(tx, s.propertyId, input(s.teamId));
      const current = await roundRow(tx, id);
      const changed = input(s.teamId, {
        name: current.name,
        startDate: "2099-06-16",
        dayPosition: 3,
        items: ["ZZ New work"],
      });

      expect(await update(tx, id, changed)).toEqual({ id });

      const visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => v.date)).toEqual(TUESDAYS);
      for (const visit of visits) {
        expect(visit).toMatchObject({ position: 3, work: ["ZZ New work"], roundIds: [id] });
      }
      expect((await roundRow(tx, id)).items.map((i) => i.description)).toEqual(["ZZ New work"]);
      expect(await auditFor(tx, "round", id)).toContainEqual({
        action: "round.updated",
        after: { propertyId: s.propertyId, changed: ["startDate", "dayPosition", "items"] },
        actorId: manager.id,
      });
      expect(JSON.stringify(await auditFor(tx, "round", id))).not.toContain("ZZ ");
    });
  });

  it("write nothing when an edit changes nothing, and leave visits alone when only the name changes", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const data = input(s.teamId);
      const { id } = await create(tx, s.propertyId, data);
      await age(tx, { ...s, roundId: id });
      const before = await visitsOf(tx, s.propertyId);

      await update(tx, id, { ...data, name: ` ${data.name} ` });

      expect((await roundRow(tx, id)).updatedAt).toEqual(UNTOUCHED);
      expect(
        (await tx.customer.findUniqueOrThrow({ where: { id: s.customerId } })).updatedAt,
      ).toEqual(UNTOUCHED);
      expect(await auditFor(tx, "round", id)).toHaveLength(1);

      await update(tx, id, { ...data, name: "ZZ E2E Renamed" });
      expect((await roundRow(tx, id)).name).toBe("ZZ E2E Renamed");
      expect(await visitsOf(tx, s.propertyId)).toEqual(before);
    });
  });

  it("save the two ticks, and leave the visits alone when only the ticks change", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const data = input(s.teamId, { allTeams: true, bakkieStays: false });
      const { id } = await create(tx, s.propertyId, data);
      const created = await roundRow(tx, id);
      expect(created.allTeams).toBe(true);
      expect(created.bakkieStays).toBe(false);
      const [listed] = await listRounds(tx, manager, { propertyId: s.propertyId });
      expect(listed).toMatchObject({ id, allTeams: true, bakkieStays: false });

      const before = await visitsOf(tx, s.propertyId);
      expect(before.length).toBeGreaterThan(0);

      await update(tx, id, { ...data, bakkieStays: true });
      const edited = await roundRow(tx, id);
      expect(edited.allTeams).toBe(true);
      expect(edited.bakkieStays).toBe(true);
      expect(await visitsOf(tx, s.propertyId)).toEqual(before);

      // A caller that leaves the ticks out keeps what the round has, and changes nothing else.
      const withoutTicks: RoundInput = { ...data };
      delete withoutTicks.allTeams;
      delete withoutTicks.bakkieStays;
      await update(tx, id, withoutTicks);
      const kept = await roundRow(tx, id);
      expect(kept.allTeams).toBe(true);
      expect(kept.bakkieStays).toBe(true);

      await update(tx, id, { ...data, allTeams: false, bakkieStays: false });
      const off = await roundRow(tx, id);
      expect(off.allTeams).toBe(false);
      expect(off.bakkieStays).toBe(false);
      expect(await visitsOf(tx, s.propertyId)).toEqual(before);
    });
  });

  it("keep a start date older than two years when edited, but refuse a new old one", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const { id } = await create(tx, s.propertyId, input(s.teamId));
      // A Monday more than two years before today, stored long ago.
      await tx.round.update({ where: { id }, data: { startDate: fromDateString("2096-06-18") } });
      const kept = input(s.teamId, { startDate: "2096-06-18", items: ["ZZ Still weekly"] });

      await update(tx, id, kept);

      const round = await roundRow(tx, id);
      expect(toDateString(round.startDate)).toBe("2096-06-18");
      expect(round.items.map((i) => i.description)).toEqual(["ZZ Still weekly"]);
      expect((await visitsOf(tx, s.propertyId)).map((v) => [v.date, v.work])).toEqual(
        MONDAYS.map((date) => [date, ["ZZ Still weekly"]]),
      );
      await expect(update(tx, id, { ...kept, startDate: "2096-06-11" })).rejects.toThrow(
        "Choose a date within 2 years of today.",
      );
      await expect(update(tx, id, { ...kept, items: [] })).rejects.toThrow(
        "Add at least one line of work.",
      );
      expect(toDateString((await roundRow(tx, id)).startDate)).toBe("2096-06-18");
    });
  });

  it("leave a moved or skipped visit where it is when edited, and do not remake its date", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const { id } = await create(tx, s.propertyId, input(s.teamId));
      const moved = await visitOn(tx, s.propertyId, "2099-06-22");
      await setVisit(tx, moved.id, { date: fromDateString("2099-06-24"), adjusted: true });
      const skipped = await visitOn(tx, s.propertyId, "2099-06-29");
      await setVisit(tx, skipped.id, { status: "SKIPPED" });

      await update(tx, id, input(s.teamId, { items: ["ZZ New work"], dayPosition: 2 }));

      const visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => v.date)).toEqual([
        "2099-06-15",
        "2099-06-24",
        "2099-06-29",
        "2099-07-06",
      ]);
      expect(visits.map((v) => v.work)).toEqual(visits.map(() => ["ZZ New work"]));
      expect(visits[1]).toMatchObject({
        id: moved.id,
        adjusted: true,
        position: 1,
        roundIds: [id],
      });
      expect(visits[2]).toMatchObject({ id: skipped.id, status: "SKIPPED", roundIds: [id] });
    });
  });

  it("leave a started visit untouched when edited or ended", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const data = input(s.teamId);
      const { id } = await create(tx, s.propertyId, data);
      const today = await visitOn(tx, s.propertyId, "2099-06-15");
      await setVisit(tx, today.id, { status: "IN_PROGRESS", arrivedAt: NOW });
      const started = await visitOn(tx, s.propertyId, "2099-06-15");

      await update(tx, id, input(s.teamId, { items: ["ZZ New work"] }));
      expect(await visitOn(tx, s.propertyId, "2099-06-15")).toEqual(started);
      expect((await visitOn(tx, s.propertyId, "2099-06-22")).work).toEqual(["ZZ New work"]);

      await endRound(tx, manager, id, NOW);
      expect(await visitsOf(tx, s.propertyId)).toEqual([started]);
    });
  });

  it("move to another team without disturbing the work of a round that stays", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const otherTeam = await makeTeam(tx);
      const staying = await create(tx, s.propertyId, input(s.teamId, { items: ["ZZ Staying"] }));
      const data = input(s.teamId, { items: ["ZZ Moving"] });
      const moving = await create(tx, s.propertyId, data);

      await update(tx, moving.id, { ...data, teamId: otherTeam });

      const visits = await visitsOf(tx, s.propertyId);
      expect(visits).toHaveLength(8);
      const of = (teamId: string) => visits.filter((v) => v.teamId === teamId);
      expect(of(s.teamId).map((v) => [v.work, v.roundIds])).toEqual(
        MONDAYS.map(() => [["ZZ Staying"], [staying.id]]),
      );
      expect(of(otherTeam).map((v) => [v.work, v.roundIds])).toEqual(
        MONDAYS.map(() => [["ZZ Moving"], [moving.id]]),
      );
    });
  });

  it("can be edited while dormant, but not for an anonymised customer or an archived property", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const { id } = await create(tx, s.propertyId, input(s.teamId));
      await setCustomer(tx, s.customerId, { status: "PAUSED" });

      await update(tx, id, input(s.teamId, { items: ["ZZ Later"] }));
      expect((await roundRow(tx, id)).items.map((i) => i.description)).toEqual(["ZZ Later"]);
      expect(await datesOf(tx, s.propertyId)).toEqual([]);

      await tx.property.update({ where: { id: s.propertyId }, data: { archivedAt: NOW } });
      await expect(update(tx, id, input(s.teamId))).rejects.toThrow(JOB_MESSAGES.propertyArchived);
      await setCustomer(tx, s.customerId, { anonymisedAt: NOW });
      await expect(update(tx, id, input(s.teamId))).rejects.toThrow("anonymised");
      expect((await roundRow(tx, id)).items.map((i) => i.description)).toEqual(["ZZ Later"]);
    });
  });

  it("come off every untouched visit from today when ended, moved ones too", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const staying = await create(tx, s.propertyId, input(s.teamId, { items: ["ZZ Staying"] }));
      const ending = await create(tx, s.propertyId, input(s.teamId, { items: ["ZZ Ending"] }));
      const alone = await create(tx, s.propertyId, input(s.teamId, { startDate: "2099-06-16" }));
      const moved = await visitOn(tx, s.propertyId, "2099-06-16");
      await setVisit(tx, moved.id, { date: fromDateString("2099-06-18"), adjusted: true });
      const past = await visitOn(tx, s.propertyId, "2099-06-23");
      await setVisit(tx, past.id, { date: fromDateString("2099-06-14") });

      await endRound(tx, manager, ending.id, NOW);
      await endRound(tx, manager, alone.id, NOW);

      const visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => v.date)).toEqual(["2099-06-14", ...MONDAYS]);
      expect(visits.slice(1).map((v) => [v.work, v.roundIds])).toEqual(
        MONDAYS.map(() => [["ZZ Staying"], [staying.id]]),
      );
      expect(visits[0]?.roundIds).toEqual([alone.id]);
      expect(await auditFor(tx, "round", alone.id)).toContainEqual({
        action: "round.ended",
        after: { propertyId: s.propertyId, visits: 3 },
        actorId: manager.id,
      });

      // Ending it again changes nothing, and it can no longer be edited.
      await endRound(tx, manager, alone.id, new Date("2099-06-16T08:00:00.000Z"));
      expect((await roundRow(tx, alone.id)).endedAt).toEqual(NOW);
      expect(await auditFor(tx, "round", alone.id)).toHaveLength(2);
      await expect(update(tx, alone.id, input(s.teamId))).rejects.toThrow(JOB_MESSAGES.roundEnded);
    });
  });
});
