import { fromDateString, toDateString } from "../quotes/reference";

/** How many of a property's newest finished jobs the proof list shows; the rest are on the property page. */
export const PROOF_JOBS_PER_PROPERTY = 5;
/** Finished jobs per page on a property's own page. */
export const PROOF_JOBS_PER_PAGE = 50;

export type ProofJob = {
  visitId: string;
  /** The visit's date, YYYY-MM-DD. */
  date: string;
  /** True when any work item was left undone. */
  someNotDone: boolean;
};

export type ProofProperty = {
  propertyId: string;
  label: string;
  archived: boolean;
  /** The next planned visit, YYYY-MM-DD, or null (none within 28 days, or an archived property). */
  nextVisit: string | null;
  /** The newest finished jobs, at most PROOF_JOBS_PER_PROPERTY. */
  jobs: ProofJob[];
  /** How many finished jobs the property has in all. */
  jobCount: number;
};

export type ProofCustomerGroup = {
  customerId: string;
  customerName: string;
  /** True for a complex seen through its managing agency (not one of the person's own customers). */
  managed: boolean;
  properties: ProofProperty[];
};

export type PortalProof = { groups: ProofCustomerGroup[] };

export type ProofJobRow = { id: string; date: Date; items: { done: boolean | null }[] };

export type ProofPropertyRow = {
  id: string;
  label: string;
  archivedAt: Date | null;
  customerId: string;
  customerName: string;
  jobCount: number;
  jobs: ProofJobRow[];
};

const naturalOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function toProofJob(row: ProofJobRow): ProofJob {
  return {
    visitId: row.id,
    date: toDateString(row.date),
    someNotDone: row.items.some((i) => i.done === false),
  };
}

/**
 * The proof list: own customers first, then managed complexes, each by name; properties by label in natural
 * order. An archived property never has a next visit. A property with no finished jobs and no next visit is
 * left out, and so is a customer with no properties left.
 */
export function groupPortalProof(input: {
  ownCustomerIds: readonly string[];
  properties: ProofPropertyRow[];
  nextVisits: ReadonlyMap<string, string>;
}): PortalProof {
  const own = new Set(input.ownCustomerIds);
  const groups = new Map<string, ProofCustomerGroup>();
  for (const p of input.properties) {
    const archived = p.archivedAt !== null;
    const nextVisit = archived ? null : (input.nextVisits.get(p.id) ?? null);
    if (p.jobCount === 0 && nextVisit === null) continue;
    let group = groups.get(p.customerId);
    if (!group) {
      group = {
        customerId: p.customerId,
        customerName: p.customerName,
        managed: !own.has(p.customerId),
        properties: [],
      };
      groups.set(p.customerId, group);
    }
    group.properties.push({
      propertyId: p.id,
      label: p.label,
      archived,
      nextVisit,
      jobs: p.jobs.map(toProofJob),
      jobCount: p.jobCount,
    });
  }
  for (const g of groups.values()) {
    g.properties.sort(
      (a, b) => naturalOrder.compare(a.label, b.label) || (a.propertyId < b.propertyId ? -1 : 1),
    );
  }
  return {
    groups: [...groups.values()].sort(
      (a, b) =>
        Number(a.managed) - Number(b.managed) ||
        a.customerName.localeCompare(b.customerName) ||
        (a.customerId < b.customerId ? -1 : 1),
    ),
  };
}

// Visit dates are stored as midnight UTC, so they are formatted in UTC to keep the same calendar day.
const longDay = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

/** "Tuesday 15 December" for a YYYY-MM-DD date (used for the next visit, always within 28 days). */
export function proofDayLabel(date: string): string {
  const parts = longDay.formatToParts(fromDateString(date));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")}`;
}
