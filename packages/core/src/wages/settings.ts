import { WAGES_SETTINGS_ID } from "../attendance/config";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import type { Db } from "../db";
import { settingsSchema, type SettingsInput } from "./schemas";
import { logWagesEvent, type WagesStore } from "./store";

export type WagesSettingsView = {
  uifEmployeeBps: number;
  uifEmployerBps: number;
  uifReference: string | null;
  photoRetentionMonths: number;
};

/** The settings row, with no role check: for use inside functions that already checked the owner. */
export async function readWagesSettings(
  store: Pick<Db, "wagesSettings">,
): Promise<WagesSettingsView> {
  return store.wagesSettings.findUniqueOrThrow({
    where: { id: WAGES_SETTINGS_ID },
    select: {
      uifEmployeeBps: true,
      uifEmployerBps: true,
      uifReference: true,
      photoRetentionMonths: true,
    },
  });
}

export async function getWagesSettings(
  store: Pick<Db, "wagesSettings">,
  actor: Actor,
): Promise<WagesSettingsView> {
  assertRole(actor, OWNER_ONLY);
  return readWagesSettings(store);
}

/** Saves the UIF rates, the UIF reference and the photo retention. Owner only. Logs the field names only. */
export async function updateWagesSettings(
  store: WagesStore,
  actor: Actor,
  input: SettingsInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  const before = await readWagesSettings(store);
  const fields = (Object.keys(data) as (keyof typeof data)[]).filter((k) => data[k] !== before[k]);
  if (fields.length === 0) return;
  await store.wagesSettings.update({
    where: { id: WAGES_SETTINGS_ID },
    data: { ...data, updatedById: actor.id },
    select: { id: true },
  });
  await logWagesEvent(store, actor, "wages.settings_changed", "wages_settings", WAGES_SETTINGS_ID, {
    fields,
  });
}
