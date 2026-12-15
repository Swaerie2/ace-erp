import { WAGES_SETTINGS_ID } from "../attendance/config";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import type { Db } from "../db";
import { fromDateString, toDateString } from "../quotes/reference";
import { COMMISSION_MESSAGES as C } from "./labels";
import { commissionSettingsSchema, type CommissionSettingsInput } from "./schemas";
import { lockCommission, logCommissionEvent, type CommissionStore } from "./store";

export type CommissionSettingsView = {
  managerMonthlyBps: number;
  ownerFirstInvoiceBps: number;
  onceOffBps: number;
  firstYearMonths: number;
  commissionManagerId: string | null;
  commissionStartsOn: string | null;
};

export type CommissionRates = Pick<
  CommissionSettingsView,
  "managerMonthlyBps" | "ownerFirstInvoiceBps" | "onceOffBps" | "firstYearMonths"
>;

/** The settings, with no role check: for use inside functions that already checked the owner. */
export async function readCommissionSettings(
  store: Pick<Db, "wagesSettings">,
): Promise<CommissionSettingsView> {
  const row = await store.wagesSettings.findUniqueOrThrow({
    where: { id: WAGES_SETTINGS_ID },
    select: {
      managerMonthlyBps: true,
      ownerFirstInvoiceBps: true,
      onceOffBps: true,
      firstYearMonths: true,
      commissionManagerId: true,
      commissionStartsOn: true,
    },
  });
  return {
    ...row,
    commissionStartsOn: row.commissionStartsOn ? toDateString(row.commissionStartsOn) : null,
  };
}

export async function getCommissionSettings(
  store: Pick<Db, "wagesSettings">,
  actor: Actor,
): Promise<CommissionSettingsView> {
  assertRole(actor, OWNER_ONLY);
  return readCommissionSettings(store);
}

/** Commission is on only when the earner and the start date are both set. */
export function commissionOn(
  s: CommissionSettingsView,
): { managerId: string; startsOn: string } | null {
  if (s.commissionManagerId === null || s.commissionStartsOn === null) return null;
  return { managerId: s.commissionManagerId, startsOn: s.commissionStartsOn };
}

/** The active managers, for the "who earns" and "brought in by" choices. Owner only. */
export async function listCommissionStaff(
  store: Pick<Db, "staffUser">,
  actor: Actor,
): Promise<{ id: string; name: string }[]> {
  assertRole(actor, OWNER_ONLY);
  return store.staffUser.findMany({
    where: { role: "MANAGER", active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

/** Saves the rates, the earner and the start date. Owner only. Logs the field names only. */
export async function updateCommissionSettings(
  store: CommissionStore,
  actor: Actor,
  input: CommissionSettingsInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = commissionSettingsSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  await lockCommission(store);
  if (data.commissionManagerId !== null) {
    const staff = await store.staffUser.findUnique({
      where: { id: data.commissionManagerId },
      select: { role: true, active: true },
    });
    if (!staff || staff.role !== "MANAGER" || !staff.active) throw new DomainError(C.notManager);
  }
  const before = await readCommissionSettings(store);
  const fields = (Object.keys(data) as (keyof typeof data)[]).filter((k) => data[k] !== before[k]);
  if (fields.length === 0) return;
  await store.wagesSettings.update({
    where: { id: WAGES_SETTINGS_ID },
    data: {
      ...data,
      commissionStartsOn:
        data.commissionStartsOn === null ? null : fromDateString(data.commissionStartsOn),
      updatedById: actor.id,
    },
    select: { id: true },
  });
  await logCommissionEvent(
    store,
    actor,
    "commission.settings_changed",
    "commission_settings",
    WAGES_SETTINGS_ID,
    { fields },
  );
}
