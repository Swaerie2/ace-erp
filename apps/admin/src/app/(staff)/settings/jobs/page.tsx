import { formatDateTimeSA, getDb, getJobSettings, OWNER_ONLY } from "@ace/core";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../invoices/pending-button";
import { cleanUpNowAction } from "./actions";
import { JobSettingsForm } from "./settings-form";

const NOTICES: Record<string, NoticeText> = {
  saved: { text: "Saved. The next clean-up uses it.", ok: true },
  cleaned: { text: "Clean-up done. The figures below are up to date.", ok: true },
  "clean-failed": {
    text: "The clean-up could not finish. Anything left is tried again next time. Try again later.",
    ok: false,
  },
};

const MB = 1024 * 1024;

/** Bytes as megabytes with one decimal, e.g. "12.5 MB". */
const megabytes = (bytes: number) => `${(bytes / MB).toFixed(1)} MB`;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl bg-white/70 p-4 ring-1 ring-charcoal/10">
      <h2 className="font-display text-lg font-semibold text-forest">{title}</h2>
      {children}
    </section>
  );
}

export default async function JobSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const staff = await requireStaff(OWNER_ONLY); // owner only
  const actor = await toActor(staff);
  const sp = await searchParams;
  const s = await getJobSettings(getDb(), actor);
  const { photos, bytes, waitingDeletion } = s.storage;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-forest">Job settings</h1>
        <p className="mt-2 text-sm text-charcoal/70">
          Job photos and signatures are proof of the work. They are only shown to staff, the people
          who receive the job report and anyone with its private link.
        </p>
      </div>
      <Notice notice={noticeFor(first(sp.notice), NOTICES)} />

      <Section title="Keeping photos">
        <JobSettingsForm months={String(s.photoRetentionMonths)} />
      </Section>

      <Section title="Storage">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-charcoal/60">Storage used</dt>
            <dd className="font-semibold">{megabytes(bytes)}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Photos kept</dt>
            <dd className="font-semibold">{photos}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Files waiting to be deleted</dt>
            <dd className="font-semibold">{waitingDeletion}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Last clean-up</dt>
            <dd className="font-semibold">
              {s.lastCleanupAt ? formatDateTimeSA(s.lastCleanupAt) : "Never"}
            </dd>
          </div>
        </dl>
        <p className="text-sm text-charcoal/70">
          The clean-up runs by itself once a day when the office uses the system. It deletes photos
          and signatures older than the setting above, uploads that never finished, and files
          waiting to be deleted.
        </p>
        <form action={cleanUpNowAction}>
          <PendingButton
            label="Clean up now"
            pendingLabel="Cleaning up..."
            className={secondaryButtonClass}
          />
        </form>
      </Section>
    </div>
  );
}
