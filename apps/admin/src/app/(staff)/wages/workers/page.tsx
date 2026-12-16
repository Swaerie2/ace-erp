import {
  formatDateSA,
  formatZAR,
  fromDateString,
  getDb,
  listRatesByWorker,
  listWorkers,
  todaySA,
  type RateRow,
  type WorkerRow,
} from "@ace/core";
import { inputClass } from "@/components/auth-card";
import { dangerButtonClass, secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { WAGES_ERROR_NOTICES } from "@/lib/wages-notice";
import { PendingButton } from "../../invoices/pending-button";
import { cardClass } from "../../jobs/ui";
import { WagesNav } from "../wages-nav";
import { removeRateAction, setJobTitleAction, setPinAction, setRateAction } from "./actions";

/** "2026-01-15" -> "15 Jan 2026". */
const day = (value: string): string => formatDateSA(fromDateString(value));

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...WAGES_ERROR_NOTICES,
  pinSet: { text: "The PIN is saved.", ok: true },
  titleSaved: { text: "The job title is saved.", ok: true },
  rateSaved: { text: "The day rate is saved.", ok: true },
  rateRemoved: { text: "The day rate is removed.", ok: true },
};

const fieldLabel = "block text-sm font-medium text-charcoal";

function pinStatus(worker: WorkerRow): string {
  if (!worker.hasPin) return "No PIN yet";
  return worker.locked ? "Locked for a few minutes" : "PIN set";
}

function currentRate(rates: readonly RateRow[], today: string): RateRow | null {
  return rates.find((r) => r.effectiveFrom <= today) ?? null;
}

function WorkerCard({
  worker,
  rates,
  today,
}: {
  worker: WorkerRow;
  rates: readonly RateRow[];
  today: string;
}) {
  const current = currentRate(rates, today);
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

      <div className="space-y-2">
        <p className="text-sm font-medium text-charcoal">
          Day rate:{" "}
          {current ? (
            <>
              {formatZAR(current.dayRateCents)}{" "}
              <span className="font-normal text-charcoal/70">
                from {day(current.effectiveFrom)}
              </span>
            </>
          ) : (
            <span className="text-red-800">No day rate yet</span>
          )}
        </p>
        {rates.length > 0 ? (
          <ul className="space-y-1 text-sm text-charcoal/80">
            {rates.map((r) => (
              <li key={r.id}>
                <details>
                  <summary className="flex min-h-10 cursor-pointer items-center justify-between gap-3">
                    <span>
                      From {day(r.effectiveFrom)}: {formatZAR(r.dayRateCents)}
                    </span>
                    <span className="font-semibold text-charcoal">
                      Remove<span className="sr-only"> the rate from {day(r.effectiveFrom)}</span>
                    </span>
                  </summary>
                  <form action={removeRateAction} className="space-y-2 pb-2">
                    <p className="text-sm text-charcoal/70">
                      Draft pay sheets will use the earlier rate instead. Approved sheets keep their
                      figures.
                    </p>
                    <input type="hidden" name="rateId" value={r.id} />
                    <PendingButton
                      label="Yes, remove this rate"
                      pendingLabel="Removing..."
                      className={dangerButtonClass}
                    />
                  </form>
                </details>
              </li>
            ))}
          </ul>
        ) : null}
        <form action={setRateAction} className="space-y-2">
          <input type="hidden" name="memberId" value={worker.memberId} />
          <label className={fieldLabel}>
            Rate applies from
            <input
              name="effectiveFrom"
              type="date"
              defaultValue={today}
              required
              className={inputClass}
            />
          </label>
          <label className={fieldLabel}>
            Day rate in rand
            <input
              name="rate"
              type="text"
              inputMode="decimal"
              required
              placeholder="350.00"
              className={inputClass}
            />
          </label>
          <PendingButton
            label="Save day rate"
            pendingLabel="Saving..."
            className={secondaryButtonClass}
          />
        </form>
      </div>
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
  const rates = await listRatesByWorker(getDb(), actor);
  const today = todaySA();
  const notice = noticeFor(first(sp.notice), NOTICES);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold text-forest">Workers and rates</h1>
        <WagesNav current="workers" />
      </div>

      <Notice notice={notice} />

      {workers.length === 0 ? (
        <p className="text-sm text-charcoal/70">There are no workers yet.</p>
      ) : (
        <ul className="space-y-3">
          {workers.map((worker) => (
            <WorkerCard
              key={worker.memberId}
              worker={worker}
              rates={rates[worker.memberId] ?? []}
              today={today}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
