// The complex switch and a complex's unit numbers. Units are archived, never deleted: old photos keep theirs.

import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { findEditableCustomer, lockCustomer } from "../customers/store";
import { unitLabelSchema } from "./schemas";
import {
  JOB_MESSAGES,
  lockProperties,
  logJobEvent,
  type JobAuditActor,
  type JobStore,
} from "./store";

/** How many units (not counting archived ones) one property can have. */
export const MAX_UNITS_PER_PROPERTY = 500;

export type AddUnitsResult = {
  added: number;
  /** Archived units brought back. */
  restored: number;
  /** The unit behind each different label typed, in that order, whether or not it was there already. */
  unitIds: string[];
};

/** Messages and the report print "Unit <label>", so the word is not part of the label. */
const LEADING_UNIT_WORD = /^(?:unit(?:\s+|$))+/i;

/** Unit labels that differ only in upper or lower case are the same unit. */
const labelKey = (label: string) => label.toLowerCase();

const naturalOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** The labels meant by what was typed: tidied, blanks left out, each once. One bad label refuses them all. */
function tidyLabels(typed: readonly string[]): string[] {
  const labels = new Map<string, string>();
  for (const text of typed) {
    const bare = text.trim().replace(LEADING_UNIT_WORD, "");
    if (bare === "") continue;
    const parsed = unitLabelSchema.safeParse(bare);
    if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
    if (!labels.has(labelKey(parsed.data))) labels.set(labelKey(parsed.data), parsed.data);
  }
  return [...labels.values()];
}

async function findProperty(store: Pick<JobStore, "property">, id: string) {
  const property = await store.property.findUnique({
    where: { id },
    select: { id: true, customerId: true, isComplex: true, archivedAt: true },
  });
  if (!property) throw new DomainError(JOB_MESSAGES.propertyNotFound);
  return property;
}

/** The property, if it and its customer may be changed. */
async function findEditableProperty(store: Pick<JobStore, "property" | "customer">, id: string) {
  const property = await findProperty(store, id);
  await findEditableCustomer(store, property.customerId);
  if (property.archivedAt) throw new DomainError(JOB_MESSAGES.propertyArchived);
  return property;
}

/** The customer lock, then the property lock. Read again afterwards. */
async function lockForChange(
  store: Pick<JobStore, "customer" | "$executeRaw">,
  property: { id: string; customerId: string },
): Promise<void> {
  await lockCustomer(store, property.customerId);
  await lockProperties(store, [property.id]);
}

export async function setPropertyComplex(
  store: JobStore,
  actor: Actor,
  propertyId: string,
  isComplex: boolean,
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const first = await findEditableProperty(store, propertyId);
  // Already set that way: write nothing.
  if (first.isComplex === isComplex) return;
  await lockForChange(store, first);
  if ((await findEditableProperty(store, propertyId)).isComplex === isComplex) return;
  await store.property.update({
    where: { id: propertyId },
    data: { isComplex },
    select: { id: true },
  });
  await logJobEvent(
    store,
    actor,
    "customer.property_complex_changed",
    "customer",
    first.customerId,
    {
      propertyId,
      isComplex,
    },
  );
}

/** The units of a property that are not archived, in natural order (2 before 10). */
export async function listUnits(
  store: Pick<JobStore, "property" | "propertyUnit">,
  actor: Actor,
  propertyId: string,
): Promise<{ id: string; label: string }[]> {
  assertRole(actor, MANAGEMENT);
  await findProperty(store, propertyId);
  const units = await store.propertyUnit.findMany({
    where: { propertyId, archivedAt: null },
    select: { id: true, label: true },
  });
  return units.sort((a, b) => naturalOrder.compare(a.label, b.label));
}

/**
 * Adds units, or brings archived ones back, for any acting party. No access check: only for callers that
 * have done their own (so it is not exported from a barrel). It takes the customer and property locks, so
 * call it before locking any round or visit.
 */
export async function addUnitLabels(
  store: JobStore,
  who: JobAuditActor,
  propertyId: string,
  typed: readonly string[],
): Promise<AddUnitsResult> {
  const labels = tidyLabels(typed);
  const plan = async () => {
    const property = await findEditableProperty(store, propertyId);
    const existing = await store.propertyUnit.findMany({
      where: { propertyId },
      select: { id: true, label: true, archivedAt: true },
    });
    const byKey = new Map(existing.map((unit) => [labelKey(unit.label), unit]));
    const missing = labels.filter((label) => !byKey.has(labelKey(label)));
    const archived = labels.flatMap((label) => {
      const unit = byKey.get(labelKey(label));
      return unit?.archivedAt ? [unit.id] : [];
    });
    const changes = missing.length + archived.length;
    const inUse = existing.filter((unit) => !unit.archivedAt).length;
    if (changes > 0 && inUse + changes > MAX_UNITS_PER_PROPERTY) {
      throw new DomainError(JOB_MESSAGES.tooManyUnits);
    }
    return { property, byKey, missing, archived, changes };
  };

  let found = await plan();
  // Nothing new: write nothing, not even the locks.
  if (found.changes > 0) {
    await lockForChange(store, found.property);
    found = await plan();
  }
  const { property, byKey, missing, archived, changes } = found;
  const ids = new Map([...byKey].map(([key, unit]) => [key, unit.id]));
  if (archived.length > 0) {
    await store.propertyUnit.updateMany({
      where: { id: { in: archived } },
      data: { archivedAt: null },
    });
  }
  if (missing.length > 0) {
    const created = await store.propertyUnit.createManyAndReturn({
      data: missing.map((label) => ({ propertyId, label })),
      select: { id: true, label: true },
    });
    for (const unit of created) ids.set(labelKey(unit.label), unit.id);
  }
  if (changes > 0) {
    await logJobEvent(store, who, "customer.units_added", "customer", property.customerId, {
      propertyId,
      added: missing.length,
      restored: archived.length,
    });
  }
  return {
    added: missing.length,
    restored: archived.length,
    unitIds: labels.map((label) => ids.get(labelKey(label))!),
  };
}

/** Adds the units typed into one box, separated by commas or new lines. */
export async function addUnits(
  store: JobStore,
  actor: Actor,
  propertyId: string,
  text: string,
): Promise<AddUnitsResult> {
  assertRole(actor, MANAGEMENT);
  return addUnitLabels(store, actor, propertyId, text.split(/[,\r\n]+/));
}

export async function archiveUnit(store: JobStore, actor: Actor, unitId: string): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const find = async () => {
    const unit = await store.propertyUnit.findUnique({
      where: { id: unitId },
      select: { propertyId: true, archivedAt: true },
    });
    if (!unit) throw new DomainError(JOB_MESSAGES.unitNotFound);
    return unit;
  };
  const first = await find();
  // Already archived: nothing to do, so write nothing.
  if (first.archivedAt) return;
  const property = await findEditableProperty(store, first.propertyId);
  await lockForChange(store, property);
  await findEditableProperty(store, property.id);
  if ((await find()).archivedAt) return;
  await store.propertyUnit.update({
    where: { id: unitId },
    data: { archivedAt: new Date() },
    select: { id: true },
  });
  await logJobEvent(store, actor, "customer.unit_archived", "customer", property.customerId, {
    propertyId: property.id,
    unitId,
  });
}
