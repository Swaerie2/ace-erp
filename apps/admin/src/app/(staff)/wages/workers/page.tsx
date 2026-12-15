import { getDb, listWorkers, type WorkerRow } from "@ace/core";
import Link from "next/link";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { ATTENDANCE_ERROR_NOTICES } from "@/lib/attendance-notice";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../invoices/pending-button";
import { backLinkClass, cardClass } from "../../jobs/ui";
import { setJobTitleAction, setPinAction } from "./actions";

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...ATTENDANCE_ERROR_NOTICES,
  pinSet: { text: "The PIN is saved.", ok: true },
  titleSaved: { text: "The job title is saved.", ok: true },
};

const fieldLabel = "block text-sm font-medium text-charcoal";

function pinStatus(worker: WorkerRow): string {
  if (!worker.hasPin) return "No PIN yet";
  return worker.locked ? "Locked for a few minutes" : "PIN set";
}

function WorkerCard({ worker }: { worker: WorkerRow }) {
  return (
    <li className={`${cardClass} space-y-3`}>
      <div className="space-y-1">
        <p className="font-semibold text-charcoal">{worker.name}</p>
        <p className="text-sm text-charcoal/70">
          {worker.teamName}. {worker.jobTitle}.
        </p>
        <p className="text-sm font-medium text-forest">{pinStatus(worker)}</p>
      </div>

      <form action={setPinAction} className="space-y-2">
        <input type="hidden" name="memberId" value={worker.memberId} />
        <label className={fieldLabel}>
          Set a new PIN
          <input
            name="pin"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            pattern="[0-9]{4,6}"
            minLength={4}
            maxLength={6}
            required
            className={inputClass}
          />
        </label>
        <p className="text-xs text-charcoal/70">
          4 to 6 digits. Tell the worker their PIN yourself; it cannot be read back.
        </p>
        <PendingButton label="Save PIN" pendingLabel="Saving..." className={secondaryButtonClass} />
      </form>

      <form action={setJobTitleAction} className="space-y-2">
        <input type="hidden" name="memberId" value={worker.memberId} />
        <label className={fieldLabel}>
          Job title
          <input
            name="jobTitle"
            type="text"
            defaultValue={worker.jobTitle}
            required
            maxLength={60}
            className={inputClass}
          />
        </label>
        <PendingButton
          label="Save job title"
          pendingLabel="Saving..."
          className={secondaryButtonClass}
        />
      </form>
    </li>
  );
}

export default async function WorkersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const sp = await searchParams;
  const workers = await listWorkers(getDb(), actor);
  const notice = noticeFor(first(sp.notice), NOTICES);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/attendance" className={backLinkClass}>
          Back to attendance
        </Link>
        <h1 className="font-display text-2xl font-semibold text-forest">Workers</h1>
        <p className="text-sm text-charcoal/70">Day rates and pay arrive with the wages sheet.</p>
      </div>

      <Notice notice={notice} />

      {workers.length === 0 ? (
        <p className="text-sm text-charcoal/70">There are no workers yet.</p>
      ) : (
        <ul className="space-y-3">
          {workers.map((worker) => (
            <WorkerCard key={worker.memberId} worker={worker} />
          ))}
        </ul>
      )}
    </div>
  );
}
