import { alertSetup } from "@ace/core/alerts";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor } from "@/components/notice";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { sendTestAlertAction } from "./actions";

const NOTICES = {
  sent: {
    text: "Test alert sent. It should arrive within a few minutes. If it does not, look in the spam folder.",
    ok: true,
  },
  "not-set-up": {
    text: "Alerts are not set up yet, so nothing was sent. The address and email settings are added in the hosting dashboard.",
    ok: false,
  },
  failed: {
    text: "The test alert could not be sent. Try again in a few minutes. If it keeps failing, check the email settings in the hosting dashboard.",
    ok: false,
  },
};

const sectionClass = "mt-6 space-y-4 rounded-2xl bg-white/70 p-4 ring-1 ring-charcoal/10";

export default async function ErrorAlertsPage({
  searchParams,
}: {
  searchParams: Promise<{ test?: string | string[] }>;
}) {
  await requireStaff(["OWNER"]); // owner only
  const sp = await searchParams;
  const setup = alertSetup();
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="font-display text-2xl font-semibold text-forest">Error alerts</h1>
      <p className="mt-2 text-sm text-charcoal/70">
        When a page or button in the staff app or the client portal fails, you get a short email. It
        says which page and when, never any client details. At most a few are sent an hour.
      </p>
      <div className="mt-4">
        <Notice notice={noticeFor(first(sp.test), NOTICES)} />
      </div>
      <section className={sectionClass} aria-labelledby="alerts-heading">
        <h2 id="alerts-heading" className="font-display text-lg font-semibold text-forest">
          Where alerts go
        </h2>
        <p className="text-sm text-charcoal">
          {setup.recipient ? `Alerts go to ${setup.recipient}.` : "Not set up."}
        </p>
        {setup.ready ? null : (
          <p className="text-sm text-charcoal/70">
            Alerts need the alert address and the email settings in the hosting dashboard. Until
            then nothing is sent.
          </p>
        )}
        <form action={sendTestAlertAction} className="border-t border-charcoal/10 pt-4">
          <button type="submit" className={secondaryButtonClass}>
            Send a test alert
          </button>
          <p className="mt-2 text-sm text-charcoal/70">
            Sends one real email to the address above, to check alerts work. Each press sends one
            email.
          </p>
        </form>
      </section>
    </div>
  );
}
