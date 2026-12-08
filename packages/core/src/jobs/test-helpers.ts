// Made-up rows for the job tests, written straight to the database inside the test's rolled-back transaction.

import { randomUUID } from "node:crypto";
import type { Prisma } from "../generated/prisma/client";
import { makeAcceptedQuote, makeBillingCustomer, serviceLine, tag } from "../invoices/test-helpers";
import { fromDateString, todaySA } from "../quotes/reference";
import type { RoundFrequencyValue, VisitSourceValue, VisitStatusValue } from "./labels";

export { crew, manager, owner } from "../quotes/test-helpers";
export { tag };

type Tx = Prisma.TransactionClient;

/** An old "last changed" time, so a test can tell whether anything touched the row since. */
export const UNTOUCHED = new Date("2000-01-01T00:00:00.000Z");

/** A staff account (no sign-in account behind it). */
export async function makeStaff(tx: Tx, opts: { active?: boolean } = {}) {
  const t = tag();
  return tx.staffUser.create({
    data: {
      id: randomUUID(),
      email: `zz.staff.${t}@example.com`,
      name: `ZZ E2E Staff ${t}`,
      role: "CREW",
      active: opts.active ?? true,
    },
    select: { id: true, name: true },
  });
}

export async function makeTeam(
  tx: Tx,
  opts: { name?: string; archived?: boolean } = {},
): Promise<string> {
  const team = await tx.team.create({
    data: {
      name: opts.name ?? `ZZ E2E Team ${tag()}`,
      updatedAt: UNTOUCHED,
      ...(opts.archived ? { archivedAt: new Date() } : {}),
    },
    select: { id: true },
  });
  return team.id;
}

export async function makeMember(
  tx: Tx,
  teamId: string,
  opts: { name?: string; staffUserId?: string; archived?: boolean } = {},
): Promise<string> {
  const member = await tx.teamMember.create({
    data: {
      teamId,
      name: opts.name ?? `ZZ E2E Member ${tag()}`,
      staffUserId: opts.staffUserId ?? null,
      ...(opts.archived ? { archivedAt: new Date() } : {}),
    },
    select: { id: true },
  });
  return member.id;
}

/** A made-up customer with one property for job work. The customer's "last changed" time is old. */
export async function makeJobProperty(
  tx: Tx,
  opts: { status?: "LEAD" | "ACTIVE" | "PAUSED" | "ARCHIVED"; isComplex?: boolean } = {},
) {
  const c = await makeBillingCustomer(tx, {
    name: `ZZ E2E Job ${tag()}`,
    ...(opts.status ? { status: opts.status } : {}),
  });
  if (opts.isComplex) {
    await tx.property.update({
      where: { id: c.propertyId },
      data: { isComplex: true },
      select: { id: true },
    });
  }
  await tx.customer.update({
    where: { id: c.customerId },
    data: { updatedAt: UNTOUCHED },
    select: { id: true },
  });
  return { customerId: c.customerId, propertyId: c.propertyId };
}

/** An accepted monthly agreement on a property: what lets a round run. */
export async function makeMonthlyAgreement(
  tx: Tx,
  input: { customerId: string; propertyId: string; startDate?: string | null; ended?: boolean },
) {
  return makeAcceptedQuote(tx, {
    customerId: input.customerId,
    propertyId: input.propertyId,
    startDate: input.startDate === undefined ? "2099-01-01" : input.startDate,
    lines: [serviceLine(115000)],
    ...(input.ended ? { agreementEnded: true } : {}),
  });
}

export async function makeRound(
  tx: Tx,
  input: {
    propertyId: string;
    teamId: string;
    frequency?: RoundFrequencyValue;
    startDate?: string;
    dayPosition?: number;
    items?: string[];
    ended?: boolean;
  },
): Promise<string> {
  const items = input.items ?? ["ZZ E2E work"];
  const round = await tx.round.create({
    data: {
      propertyId: input.propertyId,
      teamId: input.teamId,
      name: `ZZ E2E Round ${tag()}`,
      frequency: input.frequency ?? "WEEKLY",
      startDate: fromDateString(input.startDate ?? "2099-01-05"),
      dayPosition: input.dayPosition ?? 1,
      createdById: randomUUID(),
      ...(input.ended ? { endedAt: new Date() } : {}),
      items: { create: items.map((description, i) => ({ sortOrder: i + 1, description })) },
    },
    select: { id: true },
  });
  return round.id;
}

export async function makeVisit(
  tx: Tx,
  input: {
    propertyId: string;
    teamId: string;
    date: string;
    status?: VisitStatusValue;
    source?: VisitSourceValue;
    position?: number;
    items?: string[];
  },
): Promise<string> {
  const items = input.items ?? ["ZZ E2E work"];
  const visit = await tx.visit.create({
    data: {
      propertyId: input.propertyId,
      teamId: input.teamId,
      date: fromDateString(input.date),
      status: input.status ?? "PLANNED",
      source: input.source ?? "EXTRA",
      position: input.position ?? 1,
      items: { create: items.map((description, i) => ({ sortOrder: i + 1, description })) },
    },
    select: { id: true },
  });
  return visit.id;
}

/** A hand-over. It is made a day before it expires, so an already expired one can be written too. */
export async function makeFieldSession(
  tx: Tx,
  input: { teamId: string; memberId: string; expiresAt: Date; endedAt?: Date },
): Promise<string> {
  const session = await tx.fieldSession.create({
    data: {
      tokenHash: randomUUID(),
      teamId: input.teamId,
      memberId: input.memberId,
      date: fromDateString(todaySA(input.expiresAt)),
      createdById: randomUUID(),
      createdAt: new Date(input.expiresAt.getTime() - 86_400_000),
      expiresAt: input.expiresAt,
      endedAt: input.endedAt ?? null,
    },
    select: { id: true },
  });
  return session.id;
}

/** Binds a method to its own object, so a proxy can hand it out. */
const bound = (target: object, prop: string | symbol): unknown => {
  const value: unknown = Reflect.get(target, prop);
  return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
};

/**
 * The test's transaction, except that the first time the visit lock is taken on `visitId` (`lockVisits`
 * touches only the row's `updatedAt`), `change` runs just before it: what the office would do while a phone
 * waits for that lock. Everything else goes straight to `tx`.
 */
export function changedWhileLocking(tx: Tx, visitId: string, change: () => Promise<unknown>): Tx {
  let changed = false;
  const visit = new Proxy(tx.visit, {
    get(target, prop) {
      if (prop !== "updateMany") return bound(target, prop);
      return async (args: Prisma.VisitUpdateManyArgs) => {
        const keys = Object.keys(args.data ?? {});
        const isLock =
          !changed && args.where?.id === visitId && keys.length === 1 && keys[0] === "updatedAt";
        if (isLock) {
          changed = true;
          await change();
        }
        return target.updateMany(args);
      };
    },
  });
  return new Proxy(tx, {
    get(target, prop) {
      return prop === "visit" ? visit : bound(target, prop);
    },
  });
}
