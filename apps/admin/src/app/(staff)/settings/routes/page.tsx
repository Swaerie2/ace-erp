import {
  formatDateTimeSA,
  getDb,
  getRouteSettings,
  getRouteUsage,
  minutesToTime,
  OWNER_ONLY,
} from "@ace/core";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { ROUTE_ERROR_NOTICES } from "@/lib/route-notice";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../invoices/pending-button";
import { findBaseAction } from "./actions";
import { PlaceBaseForm, RouteSettingsForm } from "./settings-form";

const NOTICES: Record<string, NoticeText> = {
  saved: { text: "Saved.", ok: true },
  "base-found": { text: "The base was found on the map.", ok: true },
  "base-not-found": {
    text: "The map could not find that address with confidence. Check the address, or place the base by hand below.",
    ok: false,
  },
  "base-placed": { text: "The base is placed.", ok: true },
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

export default async function RouteSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const staff = await requireStaff(OWNER_ONLY); // owner only
  const actor = await toActor(staff);
  const sp = await searchParams;
  const db = getDb();
  const s = await getRouteSettings(db, actor);
  const usage = await getRouteUsage(db, actor);
  const based = s.baseLatitude !== null && s.baseLongitude !== null;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-forest">Route settings</h1>
        <p className="mt-2 text-sm text-charcoal/70">
          Where the teams start the day and how the day is planned. Map lookups use Google Maps and
          are only done when someone presses a button on the Routes page.
        </p>
      </div>
      <Notice notice={noticeFor(first(sp.notice), NOTICES)} />

      <Section title="Settings">
        <RouteSettingsForm
          initial={{
            baseAddress: s.baseAddress ?? "",
            dayStart: minutesToTime(s.dayStartMinute),
            dayLengthHours: String(s.dayLengthMinutes / 60),
            defaultOnSiteMinutes: String(s.defaultOnSiteMinutes),
            walkLimitMeters: String(s.walkLimitMeters),
            maxMoveSuggestions: String(s.maxMoveSuggestions),
            geocodeCapPerMonth: String(s.geocodeCapPerMonth),
            pairCapPerMonth: String(s.pairCapPerMonth),
          }}
        />
      </Section>

      <Section title="Base position">
        <p className="text-sm">
          {s.baseAddress ? s.baseAddress : "No base address yet. Enter it above and save."}
        </p>
        <p className="text-sm text-charcoal/70">
          {based && s.baseLocatedAt
            ? `On the map (${s.baseLatitude?.toFixed(4)}, ${s.baseLongitude?.toFixed(4)}), set ${formatDateTimeSA(s.baseLocatedAt)}.`
            : "Not on the map yet."}
        </p>
        {s.baseAddress ? (
          <form action={findBaseAction}>
            <PendingButton
              label="Find the base on the map"
              pendingLabel="Looking..."
              className={secondaryButtonClass}
            />
          </form>
        ) : null}
        {s.baseAddress ? <PlaceBaseForm /> : null}
      </Section>

      <Section title="Map lookups this month">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-charcoal/60">Address lookups</dt>
            <dd className="font-semibold">
              {usage.geocode} of {usage.caps.geocode}
            </dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Travel time lookups</dt>
            <dd className="font-semibold">
              {usage.routePairs} of {usage.caps.routePairs}
            </dd>
          </div>
        </dl>
        <p className="text-sm text-charcoal/70">
          The limits stop a mistake from running up the Google bill. Also set a budget alert in the
          Google Cloud billing page.
        </p>
      </Section>
    </div>
  );
}
