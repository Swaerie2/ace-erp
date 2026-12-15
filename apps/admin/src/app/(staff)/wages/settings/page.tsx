import {
  bpsToPercent,
  getCommissionSettings,
  getDb,
  getWagesSettings,
  listCommissionStaff,
} from "@ace/core";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { COMMISSION_ERROR_NOTICES } from "@/lib/commission-notice";
import { first } from "@/lib/search-params";
import { WAGES_ERROR_NOTICES } from "@/lib/wages-notice";
import { PendingButton } from "../../invoices/pending-button";
import { cardClass } from "../../jobs/ui";
import { WagesNav } from "../wages-nav";
import { saveCommissionSettingsAction, saveSettingsAction } from "./actions";

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...WAGES_ERROR_NOTICES,
  ...COMMISSION_ERROR_NOTICES,
  saved: { text: "The settings are saved.", ok: true },
  commissionSaved: { text: "The commission settings are saved.", ok: true },
};

const fieldLabel = "block text-sm font-medium text-charcoal";

export default async function WagesSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const sp = await searchParams;
  const settings = await getWagesSettings(getDb(), actor);
  const commission = await getCommissionSettings(getDb(), actor);
  const managers = await listCommissionStaff(getDb(), actor);
  const earnerKnown =
    commission.commissionManagerId === null ||
    managers.some((m) => m.id === commission.commissionManagerId);
  const notice = noticeFor(first(sp.notice), NOTICES);

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold text-forest">Wages settings</h1>
        <WagesNav current="settings" />
      </div>

      <Notice notice={notice} />

      <form action={saveSettingsAction} className={`${cardClass} space-y-4`}>
        <label className={fieldLabel}>
          UIF taken from each worker (percent of gross pay)
          <input
            name="uifEmployee"
            type="text"
            inputMode="decimal"
            defaultValue={bpsToPercent(settings.uifEmployeeBps)}
            required
            className={inputClass}
          />
        </label>
        <label className={fieldLabel}>
          UIF added by ACE (percent of gross pay)
          <input
            name="uifEmployer"
            type="text"
            inputMode="decimal"
            defaultValue={bpsToPercent(settings.uifEmployerBps)}
            required
            className={inputClass}
          />
        </label>
        <p className="text-xs text-charcoal/70">
          There is no monthly ceiling: the percentage applies to all gross pay.
        </p>
        <label className={fieldLabel}>
          UIF reference number (printed on payslips)
          <input
            name="uifReference"
            type="text"
            maxLength={40}
            defaultValue={settings.uifReference ?? ""}
            className={inputClass}
          />
        </label>
        <label className={fieldLabel}>
          Keep check in photos for (months)
          <input
            name="photoRetentionMonths"
            type="number"
            min={1}
            max={24}
            defaultValue={settings.photoRetentionMonths}
            required
            className={inputClass}
          />
        </label>
        <PendingButton
          label="Save settings"
          pendingLabel="Saving..."
          className={secondaryButtonClass}
        />
      </form>

      <h2 className="font-display text-xl font-semibold text-forest">Commission</h2>
      <form action={saveCommissionSettingsAction} className={`${cardClass} space-y-4`}>
        <label className={fieldLabel}>
          Monthly commission on a manager&apos;s own clients, for the first months (percent)
          <input
            name="managerMonthly"
            type="text"
            inputMode="decimal"
            defaultValue={bpsToPercent(commission.managerMonthlyBps)}
            required
            className={inputClass}
          />
        </label>
        <label className={fieldLabel}>
          Commission on the first monthly invoice of an owner&apos;s client (percent)
          <input
            name="ownerFirst"
            type="text"
            inputMode="decimal"
            defaultValue={bpsToPercent(commission.ownerFirstInvoiceBps)}
            required
            className={inputClass}
          />
        </label>
        <label className={fieldLabel}>
          Commission on once-off invoices (percent)
          <input
            name="onceOff"
            type="text"
            inputMode="decimal"
            defaultValue={bpsToPercent(commission.onceOffBps)}
            required
            className={inputClass}
          />
        </label>
        <label className={fieldLabel}>
          How many months the monthly commission lasts
          <input
            name="firstYearMonths"
            type="number"
            min={1}
            max={60}
            defaultValue={commission.firstYearMonths}
            required
            className={inputClass}
          />
        </label>
        <label className={fieldLabel}>
          Who earns the commission
          <select
            name="commissionManagerId"
            defaultValue={commission.commissionManagerId ?? ""}
            className={inputClass}
          >
            <option value="">Nobody (commission is switched off)</option>
            {managers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            {earnerKnown ? null : (
              <option value={commission.commissionManagerId ?? ""}>A former manager</option>
            )}
          </select>
        </label>
        <label className={fieldLabel}>
          Commission starts on
          <input
            name="commissionStartsOn"
            type="date"
            defaultValue={commission.commissionStartsOn ?? ""}
            className={inputClass}
          />
        </label>
        <p className="text-xs text-charcoal/70">
          Payments received before this date earn no commission. Leave the date empty to keep
          commission switched off.
        </p>
        <PendingButton
          label="Save commission settings"
          pendingLabel="Saving..."
          className={secondaryButtonClass}
        />
      </form>
    </div>
  );
}
