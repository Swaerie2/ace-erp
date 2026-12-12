import {
  formatCustomerNumber,
  getCustomer,
  getDb,
  getRoundFormOptions,
  listRounds,
  listTeams,
  listUnits,
  MANAGEMENT,
  ROUND_FREQUENCY_LABELS,
  roundWorkFields,
  type RoundListItem,
  type RoundState,
} from "@ace/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { dangerButtonClass, secondaryButtonClass } from "@/components/form";
import { Notice, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first, nonNegativeInt } from "@/lib/search-params";
import { PendingButton } from "../../../invoices/pending-button";
import { archiveUnitAction, endRoundAction, setComplexAction } from "../../actions";
import { jobNotice } from "../../notices";
import { backLinkClass, cardClass, formatFullDay, primaryLinkClass, summaryClass } from "../../ui";
import { RoundForm } from "./round-form";
import { UnitsForm } from "./units-form";

type Param = string | string[] | undefined;

const DONE: Record<string, NoticeText> = {
  "round-added": {
    text: "Round added. Its visits for the next 4 weeks are on the board.",
    ok: true,
  },
  "round-saved": { text: "Round saved.", ok: true },
  "round-ended": { text: "Round ended. Its visits from today on were removed.", ok: true },
  "complex-on": { text: "This property is now a complex.", ok: true },
  "complex-off": { text: "This property is no longer a complex.", ok: true },
  "units-unchanged": { text: "Those units were already on the list.", ok: true },
  "unit-archived": { text: "Unit archived.", ok: true },
};

const STATE_LABELS: Record<RoundState, string> = {
  RUNNING: "Running",
  DORMANT: "Not running",
  ENDED: "Ended",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Counts are whole numbers from the address bar; nothing typed is ever shown. */
function pageNotice(sp: { notice?: Param; added?: Param; restored?: Param }): NoticeText | null {
  if (first(sp.notice) !== "units-added") return jobNotice(first(sp.notice), DONE);
  const added = nonNegativeInt(sp.added) ?? 0;
  const restored = nonNegativeInt(sp.restored) ?? 0;
  const parts = [
    added > 0 ? `${plural(added, "unit")} added` : null,
    restored > 0 ? `${plural(restored, "archived unit")} brought back` : null,
  ].filter(Boolean);
  return { text: parts.length > 0 ? `${parts.join(", ")}.` : "Units saved.", ok: true };
}

function RoundCard({
  round,
  propertyId,
  editable,
}: {
  round: RoundListItem;
  propertyId: string;
  editable: boolean;
}) {
  const open = round.state !== "ENDED";
  return (
    <li className={`${cardClass} space-y-2`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="break-words font-semibold text-forest">{round.name}</h3>
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${round.state === "RUNNING" ? "bg-forest/10 text-forest" : "bg-charcoal/10 text-charcoal"}`}
        >
          {STATE_LABELS[round.state]}
        </span>
      </div>
      {round.state === "DORMANT" && round.reasonText ? (
        <p className="text-sm text-red-800">{round.reasonText}</p>
      ) : null}
      <p className="text-sm text-charcoal/80">
        {round.teamName} · {ROUND_FREQUENCY_LABELS[round.frequency]} · from{" "}
        {formatFullDay(round.startDate)} · position {round.dayPosition} in the day
      </p>
      {round.allTeams || round.bakkieStays ? (
        <p className="flex flex-wrap gap-2">
          {round.allTeams ? (
            <span className="rounded-full bg-forest/10 px-2.5 py-1 text-xs font-semibold text-forest">
              All teams
            </span>
          ) : null}
          {round.bakkieStays ? (
            <span className="rounded-full bg-forest/10 px-2.5 py-1 text-xs font-semibold text-forest">
              Bakkie stays
            </span>
          ) : null}
        </p>
      ) : null}
      <ul className="list-disc pl-5 text-sm text-charcoal">
        {round.items.map((item, index) => (
          <li key={index} className="break-words">
            {item}
          </li>
        ))}
      </ul>
      {editable && open ? (
        <div className="flex flex-wrap items-start gap-2 pt-1">
          <Link
            href={`/jobs/properties/${propertyId}?round=${round.id}#round`}
            className={secondaryButtonClass}
          >
            Edit<span className="sr-only">: {round.name}</span>
          </Link>
          <details className="rounded-2xl ring-1 ring-charcoal/10">
            <summary className={summaryClass}>
              End round<span className="sr-only">: {round.name}</span>
            </summary>
            <form action={endRoundAction} className="space-y-2 px-4 pb-3">
              <p className="text-sm text-charcoal/70">
                Its visits from today on are removed, including ones moved by hand. Past and started
                visits stay. An ended round cannot be started again.
              </p>
              <input type="hidden" name="propertyId" value={propertyId} />
              <input type="hidden" name="roundId" value={round.id} />
              <input type="hidden" name="confirm" value="yes" />
              <PendingButton
                label="Yes, end this round"
                pendingLabel="Ending…"
                className={dangerButtonClass}
              />
            </form>
          </details>
        </div>
      ) : null}
    </li>
  );
}

export default async function PropertyJobsPage({
  params,
  searchParams,
}: {
  params: Promise<{ propertyId: string }>;
  searchParams: Promise<{ notice?: Param; added?: Param; restored?: Param; round?: Param }>;
}) {
  const staff = await requireStaff(MANAGEMENT); // every page starts with this
  const { propertyId } = await params;
  if (!z.uuid().safeParse(propertyId).success) notFound();
  const sp = await searchParams;
  const actor = await toActor(staff);
  const db = getDb();

  // Only which customer the property belongs to; everything shown comes from the role-checked reads below.
  const owner = await db.property.findUnique({
    where: { id: propertyId },
    select: { customerId: true },
  });
  if (!owner) notFound();
  const customer = await getCustomer(db, actor, owner.customerId);
  if (!customer) notFound();
  const back = (
    <Link href={`/customers/${customer.id}?tab=properties`} className={backLinkClass}>
      <span className="min-w-0 break-words">← {customer.displayName}</span>
    </Link>
  );
  // getCustomer lists the properties that are not archived.
  const property = customer.properties.find((p) => p.id === propertyId);
  if (!property) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {back}
        <h1 className="font-display text-2xl font-semibold text-forest">Rounds and units</h1>
        <p className="text-sm text-charcoal/70">This property is archived.</p>
      </div>
    );
  }

  const editable = !customer.anonymisedAt;
  const rounds = await listRounds(db, actor, { propertyId });
  const units = await listUnits(db, actor, propertyId);
  const teams = (await listTeams(db, actor)).map((t) => ({ value: t.id, label: t.name }));
  const selfHref = `/jobs/properties/${propertyId}`;

  const roundParam = first(sp.round);
  const editing = rounds.find((r) => r.id === roundParam && r.state !== "ENDED") ?? null;
  const adding = roundParam === "new";
  const options =
    editable && (adding || editing) ? await getRoundFormOptions(db, actor, propertyId) : null;

  let roundForm: React.ReactNode = null;
  if (options && editing) {
    const work = roundWorkFields(editing.items, options.scopeChoices);
    roundForm = (
      <RoundForm
        key={editing.id}
        propertyId={propertyId}
        roundId={editing.id}
        backHref={selfHref}
        teams={teams}
        scope={work.choices}
        initial={{
          name: editing.name,
          teamId: editing.teamId,
          frequency: editing.frequency,
          // The stored date, sent back unchanged unless someone changes it.
          startDate: editing.startDate,
          dayPosition: String(editing.dayPosition),
          allTeams: editing.allTeams ? "on" : "",
          bakkieStays: editing.bakkieStays ? "on" : "",
          freeItems: work.free,
        }}
      />
    );
  } else if (options && adding) {
    roundForm = options.eligible ? (
      <RoundForm
        key="new"
        propertyId={propertyId}
        backHref={selfHref}
        teams={teams}
        scope={roundWorkFields(null, options.scopeChoices).choices}
        initial={{
          name: "",
          teamId: "",
          frequency: options.suggestedFrequency ?? "",
          startDate: options.suggestedStartDate ?? "",
          dayPosition: "1",
          allTeams: "",
          bakkieStays: "",
          freeItems: "",
        }}
      />
    ) : (
      <div id="round" className={`${cardClass} space-y-2`}>
        <h2 className="font-display text-lg font-semibold text-forest">Add a round</h2>
        <p className="text-sm text-charcoal/80">
          A round cannot be added here yet. {options.reasonText}
        </p>
        <p className="text-sm text-charcoal/70">
          Rounds need an active customer with an accepted monthly agreement on this property.
          Once-off work is added as a single job.
        </p>
        <Link href={selfHref} className={backLinkClass}>
          Close
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {back}
      <div>
        <h1 className="break-words font-display text-2xl font-semibold text-forest">
          {property.label}
        </h1>
        <p className="text-sm text-charcoal/60">
          Rounds and units · {customer.displayName} {formatCustomerNumber(customer.number)}
        </p>
      </div>
      <Notice notice={pageNotice(sp)} />
      {editable ? null : (
        <p className="text-sm text-charcoal/70">
          This customer has been anonymised, so nothing here can be changed.
        </p>
      )}

      <section aria-labelledby="rounds-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="rounds-heading" className="font-display text-lg font-semibold text-forest">
            Rounds
          </h2>
          {editable && !adding ? (
            <Link href={`${selfHref}?round=new#round`} className={primaryLinkClass}>
              Add a round
            </Link>
          ) : null}
        </div>
        {roundForm}
        {rounds.length === 0 ? (
          <p className="text-sm text-charcoal/60">No rounds yet.</p>
        ) : (
          <ul className="space-y-3">
            {rounds.map((round) => (
              <RoundCard key={round.id} round={round} propertyId={propertyId} editable={editable} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="complex-heading" className="space-y-3">
        <h2 id="complex-heading" className="font-display text-lg font-semibold text-forest">
          Complex and units
        </h2>
        <div className={`${cardClass} space-y-3`}>
          <p className="text-sm text-charcoal">
            {property.isComplex
              ? "This property is a complex. Photos on a job are tagged with a unit number or Common area."
              : "This property is not a complex."}
          </p>
          {editable ? (
            <form action={setComplexAction}>
              <input type="hidden" name="propertyId" value={propertyId} />
              <input type="hidden" name="complex" value={property.isComplex ? "no" : "yes"} />
              <PendingButton
                label={property.isComplex ? "Mark as not a complex" : "Mark as a complex"}
                pendingLabel="Saving…"
                className={secondaryButtonClass}
              />
            </form>
          ) : null}
        </div>
        {property.isComplex || units.length > 0 ? (
          <div className={`${cardClass} space-y-4`}>
            <h3 className="font-semibold text-forest">Units ({units.length})</h3>
            {units.length === 0 ? (
              <p className="text-sm text-charcoal/60">No units yet.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {units.map((unit) => (
                  <li
                    key={unit.id}
                    className="flex items-center gap-1 rounded-full bg-white py-1 pl-3 pr-1 text-sm ring-1 ring-charcoal/15"
                  >
                    <span className="break-all">Unit {unit.label}</span>
                    {editable ? (
                      <form action={archiveUnitAction}>
                        <input type="hidden" name="propertyId" value={propertyId} />
                        <input type="hidden" name="unitId" value={unit.id} />
                        <PendingButton
                          label="Archive"
                          pendingLabel="Archiving…"
                          ariaLabel={`Archive unit ${unit.label}`}
                          className="inline-flex min-h-10 items-center rounded-full px-3 text-xs font-semibold text-red-800 hover:bg-red-50"
                        />
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {editable ? <UnitsForm propertyId={propertyId} /> : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
