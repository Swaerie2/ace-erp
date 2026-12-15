"use server";

import {
  COMMISSION_MESSAGES,
  DomainError,
  percentToBps,
  updateCommissionSettings,
  updateWagesSettings,
  WAGES_MESSAGES,
} from "@ace/core";
import { commissionNoticeCode } from "@/lib/commission-notice";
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

/** Saves the commission rates (as percentages), who earns it and the start date. Owner only. */
export async function saveCommissionSettingsAction(formData: FormData): Promise<void> {
  const monthly = percentToBps(field(formData, "managerMonthly"));
  const ownerFirst = percentToBps(field(formData, "ownerFirst"));
  const onceOff = percentToBps(field(formData, "onceOff"));
  const months = field(formData, "firstYearMonths");
  const earner = field(formData, "commissionManagerId");
  const startsOn = field(formData, "commissionStartsOn");
  await runOwner(
    "/wages/settings",
    "commissionSaved",
    async (actor, tx) => {
      if (monthly === null || ownerFirst === null || onceOff === null) {
        throw new DomainError(COMMISSION_MESSAGES.rateRule);
      }
      await updateCommissionSettings(tx, actor, {
        managerMonthlyBps: monthly,
        ownerFirstInvoiceBps: ownerFirst,
        onceOffBps: onceOff,
        firstYearMonths: /^\d{1,3}$/.test(months) ? Number(months) : 0,
        commissionManagerId: earner === "" ? null : earner,
        commissionStartsOn: startsOn === "" ? null : startsOn,
      });
    },
    commissionNoticeCode,
  );
}
