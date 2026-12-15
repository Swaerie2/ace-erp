import { bpsToPercent, getDb, getWagesSettings } from "@ace/core";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { WAGES_ERROR_NOTICES } from "@/lib/wages-notice";
import { PendingButton } from "../../invoices/pending-button";
import { cardClass } from "../../jobs/ui";
import { WagesNav } from "../wages-nav";
import { saveSettingsAction } from "./actions";

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...WAGES_ERROR_NOTICES,
  saved: { text: "The settings are saved.", ok: true },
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
    </div>
  );
}
