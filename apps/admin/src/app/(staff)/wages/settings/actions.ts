"use server";

import { DomainError, percentToBps, updateWagesSettings, WAGES_MESSAGES } from "@ace/core";
import { field, runOwner } from "../run";

/** Saves the UIF rates (as percentages), the UIF reference and the photo retention. Owner only. */
export async function saveSettingsAction(formData: FormData): Promise<void> {
  const employee = percentToBps(field(formData, "uifEmployee"));
  const employer = percentToBps(field(formData, "uifEmployer"));
  const months = field(formData, "photoRetentionMonths");
  await runOwner("/wages/settings", "saved", async (actor, tx) => {
    if (employee === null || employer === null) throw new DomainError(WAGES_MESSAGES.percentRule);
    await updateWagesSettings(tx, actor, {
      uifEmployeeBps: employee,
      uifEmployerBps: employer,
      uifReference: field(formData, "uifReference"),
      photoRetentionMonths: /^\d{1,3}$/.test(months) ? Number(months) : 0,
    });
  });
}
