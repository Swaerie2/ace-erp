import { getBroughtBy, getDb, listCommissionStaff, type Actor } from "@ace/core";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { COMMISSION_ERROR_NOTICES } from "@/lib/commission-notice";
import { PendingButton } from "../../invoices/pending-button";
import { cardClass } from "../../jobs/ui";
import { setBroughtByAction } from "../actions";

const NOTICES: Record<string, NoticeText> = {
  ...COMMISSION_ERROR_NOTICES,
  saved: { text: "Saved.", ok: true },
  generic: { text: "That could not be saved. Refresh the page and try again.", ok: false },
};

/**
 * Owner only: who brought this customer in. It decides who earns commission on the customer's payments.
 * The page shows this card to the owner only; the manager never receives the value.
 */
export async function BroughtByCard({
  customerId,
  actor,
  notice,
}: {
  customerId: string;
  actor: Actor;
  notice: string | undefined;
}) {
  const [current, staff] = await Promise.all([
    getBroughtBy(getDb(), actor, customerId),
    listCommissionStaff(getDb(), actor),
  ]);
  const known = current === null || staff.some((s) => s.id === current);
  return (
    <section aria-labelledby="brought-by-heading" className={`${cardClass} space-y-3`}>
      <h2 id="brought-by-heading" className="font-display text-lg font-semibold text-forest">
        Brought in by
      </h2>
      <p className="text-sm text-charcoal/80">
        Decides who earns commission on this customer&apos;s payments. A change applies to every
        payment since the commission start date that is not yet on an approved or paid statement.
        Only you can see this. Leave it on the owner for clients you brought in yourself.
      </p>
      <Notice notice={noticeFor(notice, NOTICES)} />
      <form action={setBroughtByAction} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="customerId" value={customerId} />
        <label className="block text-sm font-medium text-charcoal">
          Who
          <select name="staffUserId" defaultValue={current ?? ""} className={inputClass}>
            <option value="">The owner</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            {known || current === null ? null : <option value={current}>A former manager</option>}
          </select>
        </label>
        <PendingButton label="Save" pendingLabel="Saving..." className={secondaryButtonClass} />
      </form>
    </section>
  );
}
