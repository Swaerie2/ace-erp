import {
  formatDateTimeSA,
  getDb,
  getRouteSettings,
  getTravelStatus,
  learnedOnSiteMinutes,
  listPlaces,
  listWalkOverrides,
  LOCATION_STATUS_LABELS,
  MANAGEMENT,
} from "@ace/core";
import Link from "next/link";
import { SelectField, secondaryButtonClass, TextField } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { ROUTE_ERROR_NOTICES } from "@/lib/route-notice";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../invoices/pending-button";
import { backLinkClass, cardClass } from "../ui";
import {
  findLocationsAction,
  findOneLocationAction,
  manualLocationAction,
  refreshTravelTimesAction,
  walkOverrideAction,
} from "./actions";

/** A button press can ask the map service for many answers: allow more than the platform's short default. */
export const maxDuration = 120;

type Param = string | string[] | undefined;

/** A whole number from the address bar, or 0: nothing else is ever shown. */
function count(value: Param): number {
  const text = first(value);
  return text && /^\d{1,6}$/.test(text) ? Number(text) : 0;
}

const CAP_SENTENCE =
  "The monthly lookup limit was reached, so the rest waits until it is raised or next month.";

function locatedNotice(sp: Record<string, Param>, capped: boolean): NoticeText {
  const found = count(sp.found);
  const notFound = count(sp.notFound);
  const remaining = count(sp.remaining);
  const parts = [`Found ${found} ${found === 1 ? "position" : "positions"}.`];
  if (notFound > 0) {
    parts.push(
      `${notFound} could not be found with confidence. Place ${notFound === 1 ? "it" : "them"} by hand.`,
    );
  }
  if (remaining > 0) parts.push(`${remaining} still to do. Press the button again.`);
  if (capped) parts.push(CAP_SENTENCE);
  return { text: parts.join(" "), ok: notFound === 0 && !capped };
}

function travelNotice(sp: Record<string, Param>, code: string): NoticeText {
  if (code === "travel-current") return { text: "Travel times are already up to date.", ok: true };
  const fetched = count(sp.fetched);
  const remaining = count(sp.remaining);
  const parts = [`Saved ${fetched} travel ${fetched === 1 ? "time" : "times"}.`];
  if (remaining > 0 && code !== "travel-cap") {
    parts.push(`${remaining} still to do. Press the button again.`);
  }
  if (code === "travel-cap") parts.push(CAP_SENTENCE);
  return { text: parts.join(" "), ok: code !== "travel-cap" };
}

const STATIC_NOTICES: Record<string, NoticeText> = {
  placed: { text: "The position was saved.", ok: true },
  "walk-saved": { text: "Saved.", ok: true },
  ...ROUTE_ERROR_NOTICES,
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl bg-white/70 p-4 ring-1 ring-charcoal/10">
      <h2 className="font-display text-lg font-semibold text-forest">{title}</h2>
      {children}
    </section>
  );
}

const STATUS_CLASS: Record<string, string> = {
  FOUND: "bg-forest/10 text-forest",
  MANUAL: "bg-forest/10 text-forest",
  NOT_FOUND: "bg-red-50 text-red-800",
  NONE: "bg-charcoal/10 text-charcoal/70",
};

export default async function RoutesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(MANAGEMENT);
  const actor = await toActor(staff);
  const sp = await searchParams;
  const db = getDb();
  const [settings, overview, travel, overrides, learned] = await Promise.all([
    getRouteSettings(db, actor),
    listPlaces(db, actor),
    getTravelStatus(db, actor),
    listWalkOverrides(db, actor),
    learnedOnSiteMinutes(db, actor),
  ]);

  const code = first(sp.notice);
  const notice =
    code === "located" || code === "located-cap"
      ? locatedNotice(sp, code === "located-cap")
      : code === "travel-updated" || code === "travel-cap" || code === "travel-current"
        ? travelNotice(sp, code)
        : noticeFor(code, STATIC_NOTICES);

  const { places, counts } = overview;
  const located = places.filter(
    (p) => p.locationStatus === "FOUND" || p.locationStatus === "MANUAL",
  );
  const options = located.map((p) => ({ value: p.id, label: `${p.customerName}, ${p.label}` }));
  const baseText = settings.baseAddress
    ? settings.baseLatitude !== null
      ? `${settings.baseAddress} (on the map)`
      : `${settings.baseAddress} (not found on the map yet)`
    : "No base address yet.";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-forest">Routes</h1>
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/jobs/routes/day" className={secondaryButtonClass}>
            Plan a day
          </Link>
          <Link href="/jobs/routes/moves" className={secondaryButtonClass}>
            Route moves
          </Link>
          <Link href="/jobs" className={backLinkClass}>
            Back to jobs
          </Link>
        </div>
      </div>
      <p className="text-sm text-charcoal/70">
        This is the groundwork for planning the day: where each property is, how long it takes to
        get between them, and which ones are close enough to walk. Nothing here changes a job or a
        round.
      </p>
      <Notice notice={notice} />

      <Section title="Base">
        <p className="text-sm">{baseText}</p>
        {staff.role === "OWNER" ? (
          <Link
            href="/settings/routes"
            className="text-sm font-semibold text-forest hover:underline"
          >
            Route settings
          </Link>
        ) : (
          <p className="text-sm text-charcoal/70">The owner sets the base in Route settings.</p>
        )}
      </Section>

      <Section title="Places">
        <p className="text-sm text-charcoal/70">
          {places.length} {places.length === 1 ? "property" : "properties"}: {counts.FOUND} found,{" "}
          {counts.MANUAL} placed by hand, {counts.NOT_FOUND} not found, {counts.NONE} not looked up
          yet.
        </p>
        <div className="flex flex-wrap gap-2">
          {counts.NONE > 0 ? (
            <form action={findLocationsAction}>
              <PendingButton
                label="Find locations"
                pendingLabel="Looking..."
                className={secondaryButtonClass}
              />
            </form>
          ) : null}
          {counts.NOT_FOUND > 0 ? (
            <form action={findLocationsAction}>
              <input type="hidden" name="retry" value="1" />
              <PendingButton
                label="Try the not found ones again"
                pendingLabel="Looking..."
                className={secondaryButtonClass}
              />
            </form>
          ) : null}
        </div>
        <p className="text-xs text-charcoal/60">
          Up to 25 are looked up each time you press the button. Each one counts against the monthly
          lookup limit.
        </p>
        {places.length === 0 ? (
          <p className="text-sm text-charcoal/70">There are no properties yet.</p>
        ) : (
          <ul className="space-y-3">
            {places.map((p) => {
              const minutes = learned.get(p.id);
              return (
                <li key={p.id} className={cardClass}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-charcoal">
                        {p.customerName}, {p.label}
                      </p>
                      <p className="text-sm text-charcoal/70">{p.address}</p>
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_CLASS[p.locationStatus] ?? ""}`}
                    >
                      {LOCATION_STATUS_LABELS[p.locationStatus]}
                    </span>
                  </div>
                  <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-charcoal/60">Days and times</dt>
                      <dd>{p.restrictions ?? "Any day"}</dd>
                    </div>
                    <div>
                      <dt className="text-charcoal/60">Time on site</dt>
                      <dd>
                        {minutes !== undefined
                          ? `${minutes} min, from past visits`
                          : `${settings.defaultOnSiteMinutes} min, the usual`}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-charcoal/60">Position</dt>
                      <dd>
                        {p.latitude !== null && p.longitude !== null ? (
                          <a
                            href={`https://www.google.com/maps?q=${p.latitude},${p.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold text-forest hover:underline"
                          >
                            Open on the map
                          </a>
                        ) : (
                          "None"
                        )}
                        {p.locatedAt ? (
                          <span className="block text-xs text-charcoal/60">
                            {formatDateTimeSA(p.locatedAt)}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap items-start gap-3">
                    {p.locationStatus === "MANUAL" ? (
                      <details className="min-w-60">
                        <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm font-semibold text-forest">
                          Find again
                        </summary>
                        <form action={findOneLocationAction} className="mt-2 space-y-2">
                          <input type="hidden" name="propertyId" value={p.id} />
                          <p className="text-sm text-red-800">
                            This position was placed by hand. Finding it again counts as a lookup
                            and replaces your position with what the map finds.
                          </p>
                          <PendingButton
                            label="Replace my position"
                            pendingLabel="Looking..."
                            className={secondaryButtonClass}
                          />
                        </form>
                      </details>
                    ) : (
                      <form action={findOneLocationAction}>
                        <input type="hidden" name="propertyId" value={p.id} />
                        <PendingButton
                          label="Find again"
                          pendingLabel="Looking..."
                          className={secondaryButtonClass}
                        />
                      </form>
                    )}
                    <details className="min-w-60 flex-1">
                      <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm font-semibold text-forest">
                        Place by hand
                      </summary>
                      <form action={manualLocationAction} className="mt-2 space-y-2">
                        <input type="hidden" name="propertyId" value={p.id} />
                        <TextField
                          label="Latitude and longitude, or a full Google Maps link"
                          name="coordinates"
                          required
                          hint="Like -26.2041, 28.0473. A short link will not work."
                        />
                        <PendingButton
                          label="Save position"
                          pendingLabel="Saving..."
                          className={secondaryButtonClass}
                        />
                      </form>
                    </details>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title="Travel times">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-charcoal/60">Properties with a position</dt>
            <dd className="font-semibold">{travel.locatedCount}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Last updated</dt>
            <dd className="font-semibold">
              {travel.lastFetchedAt ? formatDateTimeSA(travel.lastFetchedAt) : "Never"}
            </dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Driving times waiting</dt>
            <dd className="font-semibold">{travel.drivePending}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Walking times waiting</dt>
            <dd className="font-semibold">{travel.walkPending}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Pairs close enough to walk</dt>
            <dd className="font-semibold">{travel.walkablePairs}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Lookups this month</dt>
            <dd className="font-semibold">
              {travel.usage.geocode} of {travel.caps.geocode} addresses, {travel.usage.routePairs}{" "}
              of {travel.caps.routePairs} travel times
            </dd>
          </div>
        </dl>
        {!travel.baseReady ? (
          <p className="text-sm text-charcoal/70">
            The base must be found on the map before travel times can be saved.
          </p>
        ) : travel.drivePending + travel.walkPending > 0 ? (
          <form action={refreshTravelTimesAction}>
            <PendingButton
              label="Update travel times"
              pendingLabel="Updating..."
              className={secondaryButtonClass}
            />
          </form>
        ) : (
          <p className="text-sm text-charcoal/70">Travel times are up to date.</p>
        )}
      </Section>

      <Section title="Walking between properties">
        <p className="text-sm text-charcoal/70">
          Two properties count as walkable when the walk is {settings.walkLimitMeters} metres or
          less
          {staff.role === "OWNER" ? " (change the limit in Route settings)" : ""}. Use this to
          override that for one pair: for example a gate that is locked, or a short cut across a
          field.
        </p>
        {options.length < 2 ? (
          <p className="text-sm text-charcoal/70">
            Two properties need a position before they can be paired.
          </p>
        ) : (
          <form action={walkOverrideAction} className="grid gap-3 sm:grid-cols-2">
            <SelectField
              label="First property"
              name="a"
              required
              options={[{ value: "", label: "Choose..." }, ...options]}
            />
            <SelectField
              label="Second property"
              name="b"
              required
              options={[{ value: "", label: "Choose..." }, ...options]}
            />
            <SelectField
              label="They are"
              name="choice"
              required
              options={[
                { value: "", label: "Choose..." },
                { value: "walkable", label: "Walkable" },
                { value: "never", label: "Never walkable" },
                { value: "automatic", label: "Decided by distance (remove my choice)" },
              ]}
            />
            <div className="flex items-end">
              <PendingButton
                label="Save"
                pendingLabel="Saving..."
                className={secondaryButtonClass}
              />
            </div>
          </form>
        )}
        {overrides.length > 0 ? (
          <ul className="space-y-2">
            {overrides.map((o) => (
              <li
                key={`${o.propertyAId}:${o.propertyBId}`}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span>
                  {o.aName} and {o.bName}:{" "}
                  <strong>{o.walkable ? "walkable" : "never walkable"}</strong>
                </span>
                <form action={walkOverrideAction}>
                  <input type="hidden" name="a" value={o.propertyAId} />
                  <input type="hidden" name="b" value={o.propertyBId} />
                  <input type="hidden" name="choice" value="automatic" />
                  <PendingButton
                    label="Remove"
                    pendingLabel="Removing..."
                    className={secondaryButtonClass}
                  />
                </form>
              </li>
            ))}
          </ul>
        ) : null}
      </Section>
    </div>
  );
}
