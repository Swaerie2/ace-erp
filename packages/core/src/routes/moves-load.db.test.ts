import { describe, expect, it } from "vitest";
import type { Prisma } from "../generated/prisma/client";
import { makeJobProperty, makeMonthlyAgreement, makeRound, makeTeam } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { readMoveModel } from "./moves-load";
import { ROUTE_SETTINGS_ID } from "./settings";
import { cleanRouteTables, isolateProperties, placeAt } from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** Minutes from the base along a straight road. */
const MINUTES: Record<string, number> = { A: 30, B: 10, C: 20 };

type Fixture = { teamId: string; propertyIds: Record<string, string> };

/**
 * A base, one team (every other team is set aside) and the named made-up properties, each with an accepted
 * monthly agreement and fresh drive times to the base and to each other. Properties not named here do not exist.
 */
async function setUp(tx: Tx, names: string[], opts: { withBase?: boolean } = {}): Promise<Fixture> {
  await cleanRouteTables(tx);
  const teamId = await makeTeam(tx);
  await tx.team.updateMany({ where: { id: { not: teamId } }, data: { archivedAt: new Date() } });
  const propertyIds: Record<string, string> = {};
  for (const name of names) {
    const property = await makeJobProperty(tx);
    await makeMonthlyAgreement(tx, property);
    propertyIds[name] = property.propertyId;
    await placeAt(tx, property.propertyId, -26.2 - MINUTES[name]! / 1000, 28.2);
  }
  await isolateProperties(tx, Object.values(propertyIds));
  if (opts.withBase !== false) {
    await tx.routeSettings.create({
      data: {
        id: ROUTE_SETTINGS_ID,
        baseAddress: "1 Made Up Yard",
        baseLatitude: -26.2,
        baseLongitude: 28.2,
        baseLocatedAt: new Date("2099-06-01T08:00:00.000Z"),
      },
    });
  }
  const nameOf = (node: string) => Object.keys(propertyIds).find((k) => propertyIds[k] === node);
  const at = (node: string) => (node === "base" ? 0 : MINUTES[nameOf(node)!]!);
  const nodes = ["base", ...Object.values(propertyIds)];
  await tx.travelTime.createMany({
    data: nodes.flatMap((from) =>
      nodes
        .filter((to) => to !== from)
        .map((to) => ({
          fromNode: from,
          toNode: to,
          mode: "DRIVE" as const,
          seconds: Math.abs(at(from) - at(to)) * 60,
          meters: 1000,
          fetchedAt: new Date("2099-06-10T08:00:00.000Z"),
        })),
    ),
  });
  return { teamId, propertyIds };
}

describe.skipIf(!dbTestsEnabled)("readMoveModel", () => {
  it("reads each running round with its team, day, position, window and allowed days", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds } = await setUp(tx, ["A", "B"]);
      await tx.property.update({
        where: { id: propertyIds.A! },
        data: {
          allowedWeekdays: ["Monday", "Wednesday"],
          windowStartMinute: 480,
          windowEndMinute: 720,
        },
        select: { id: true },
      });
      const roundA = await makeRound(tx, {
        propertyId: propertyIds.A!,
        teamId,
        frequency: "FORTNIGHTLY",
        startDate: "2099-06-17",
        dayPosition: 2,
      });
      const roundB = await makeRound(tx, {
        propertyId: propertyIds.B!,
        teamId,
        frequency: "WEEKLY",
        startDate: "2099-06-15",
        dayPosition: 1,
      });
      const load = await readMoveModel(tx);
      if ("problem" in load) throw new Error(load.problem);
      expect(load.leftOut).toBe(0);
      expect(load.input.teamIds).toEqual([teamId]);
      expect(load.input.rounds).toHaveLength(2);
      const a = load.input.rounds.find((r) => r.id === roundA)!;
      expect(a).toMatchObject({
        propertyId: propertyIds.A,
        teamId,
        frequency: "FORTNIGHTLY",
        startDate: "2099-06-17",
        dayPosition: 2,
        allTeams: false,
        bakkieStays: false,
        onSiteMinutes: 60,
        windowStartMinute: 480,
        windowEndMinute: 720,
        allowedWeekdays: ["Monday", "Wednesday"],
      });
      const b = load.input.rounds.find((r) => r.id === roundB)!;
      expect(b.windowStartMinute).toBeNull();
      expect(b.allowedWeekdays).toEqual([]);
      expect(load.input.plan.dayStartMinute).toBe(load.settings.dayStartMinute);
      expect(load.input.plan.driveSeconds("base", propertyIds.A!)).toBe(30 * 60);
      expect(load.input.plan.driveSeconds(propertyIds.A!, propertyIds.B!)).toBe(20 * 60);
      expect(load.roundMeta.get(roundA)).toMatchObject({
        propertyId: propertyIds.A,
        teamId,
        frequency: "FORTNIGHTLY",
        startDate: "2099-06-17",
      });
    });
  });

  it("counts a running round whose property has no position, and leaves it out", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds } = await setUp(tx, ["A", "B", "C"]);
      await tx.property.update({
        where: { id: propertyIds.C! },
        data: { latitude: null, longitude: null, locationStatus: "NONE" },
        select: { id: true },
      });
      await makeRound(tx, { propertyId: propertyIds.A!, teamId });
      await makeRound(tx, { propertyId: propertyIds.B!, teamId });
      const noPosition = await makeRound(tx, { propertyId: propertyIds.C!, teamId });
      const load = await readMoveModel(tx);
      if ("problem" in load) throw new Error(load.problem);
      expect(load.input.rounds).toHaveLength(2);
      expect(load.input.rounds.map((r) => r.id)).not.toContain(noPosition);
      expect(load.leftOut).toBe(1);
    });
  });

  it("counts a located round with no fresh travel times", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds } = await setUp(tx, ["A", "B"]);
      await tx.travelTime.deleteMany({
        where: { OR: [{ fromNode: propertyIds.B! }, { toNode: propertyIds.B! }] },
      });
      await makeRound(tx, { propertyId: propertyIds.A!, teamId });
      await makeRound(tx, { propertyId: propertyIds.B!, teamId });
      const load = await readMoveModel(tx);
      if ("problem" in load) throw new Error(load.problem);
      expect(load.input.rounds.map((r) => r.propertyId)).toEqual([propertyIds.A]);
      expect(load.leftOut).toBe(1);
    });
  });

  it("leaves out an ended round, and rounds of an anonymised or dormant customer", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds } = await setUp(tx, ["A", "B", "C"]);
      await makeRound(tx, { propertyId: propertyIds.A!, teamId, ended: true });
      const anonymised = await tx.property.findUniqueOrThrow({
        where: { id: propertyIds.B! },
        select: { customerId: true },
      });
      await tx.customer.update({
        where: { id: anonymised.customerId },
        data: { anonymisedAt: new Date() },
        select: { id: true },
      });
      await makeRound(tx, { propertyId: propertyIds.B!, teamId });
      const paused = await tx.property.findUniqueOrThrow({
        where: { id: propertyIds.C! },
        select: { customerId: true },
      });
      await tx.customer.update({
        where: { id: paused.customerId },
        data: { status: "PAUSED" },
        select: { id: true },
      });
      await makeRound(tx, { propertyId: propertyIds.C!, teamId });
      const load = await readMoveModel(tx);
      if ("problem" in load) throw new Error(load.problem);
      expect(load.input.rounds).toEqual([]);
      expect(load.leftOut).toBe(0);
    });
  });

  it("leaves out the rounds of a property with no current monthly agreement", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds } = await setUp(tx, ["A"]);
      const bare = await makeJobProperty(tx);
      await placeAt(tx, bare.propertyId, -26.21, 28.2);
      await makeRound(tx, { propertyId: propertyIds.A!, teamId });
      await makeRound(tx, { propertyId: bare.propertyId, teamId });
      const load = await readMoveModel(tx);
      if ("problem" in load) throw new Error(load.problem);
      expect(load.input.rounds.map((r) => r.propertyId)).toEqual([propertyIds.A]);
    });
  });

  it("leaves an archived team out of the teams, and its rounds out of the model", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds } = await setUp(tx, ["A", "B"]);
      const archived = await makeTeam(tx, { archived: true });
      await makeRound(tx, { propertyId: propertyIds.A!, teamId });
      await makeRound(tx, { propertyId: propertyIds.B!, teamId: archived });
      const load = await readMoveModel(tx);
      if ("problem" in load) throw new Error(load.problem);
      expect(load.input.teamIds).toEqual([teamId]);
      expect(load.input.rounds.map((r) => r.propertyId)).toEqual([propertyIds.A]);
    });
  });

  it("says so when there is no base, and when there is no active team", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds } = await setUp(tx, ["A"], { withBase: false });
      await makeRound(tx, { propertyId: propertyIds.A!, teamId });
      expect(await readMoveModel(tx)).toEqual({ problem: "no-base" });
      await tx.routeSettings.create({
        data: {
          id: ROUTE_SETTINGS_ID,
          baseAddress: "1 Made Up Yard",
          baseLatitude: -26.2,
          baseLongitude: 28.2,
          baseLocatedAt: new Date("2099-06-01T08:00:00.000Z"),
        },
      });
      await tx.team.updateMany({ data: { archivedAt: new Date() } });
      expect(await readMoveModel(tx)).toEqual({ problem: "no-teams" });
    });
  });
});
