// Shared pieces of the day screens. Hook-free and without event handlers of their own, so server pages can
// use them (the links that leave the day are the GuardedLink client component).

import type { JobActor } from "@ace/core";
import { GuardedLink } from "../day-queues";
import { HANDOVER_ENDED, MANAGER_SIGN_IN } from "../words";

export const bigButtonClass =
  "inline-flex min-h-12 w-full items-center justify-center rounded-full bg-forest px-5 py-3 font-display text-base font-semibold text-cream transition-colors hover:bg-forest-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest disabled:cursor-not-allowed disabled:opacity-60";

export const dayButtonClass =
  "inline-flex min-h-11 items-center justify-center rounded-full border border-forest/30 px-4 py-2 font-display text-sm font-semibold text-forest transition-colors hover:bg-forest hover:text-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest disabled:cursor-not-allowed disabled:opacity-60";

export const dayLinkClass =
  "inline-flex min-h-11 items-center text-sm font-semibold text-forest underline-offset-2 hover:underline";

export const sectionClass = "rounded-2xl bg-white/70 p-4 ring-1 ring-charcoal/10";

export const sectionTitleClass = "font-display text-lg font-semibold text-forest";

/** The summary line of a folded section, at least 44px high. */
export const summaryClassDay =
  "flex min-h-11 cursor-pointer items-center font-display text-lg font-semibold text-forest";

/** The page shown when the hand-over on this phone no longer works and nobody is signed in. */
export function HandoverEnded() {
  return (
    <main className="space-y-4">
      <h1 className="font-display text-2xl font-semibold text-forest">Hand-over ended</h1>
      <p
        role="alert"
        className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200"
      >
        {HANDOVER_ENDED}
      </p>
      <GuardedLink href="/login" className={dayButtonClass} leavesDay>
        {MANAGER_SIGN_IN}
      </GuardedLink>
    </main>
  );
}

/**
 * Who is holding the phone, at the top of each day page. A handed-over phone gets only the manager sign-in
 * link; staff get a way back to the staff area.
 */
export function WhoBar({ who, teamName }: { who: JobActor; teamName?: string | null }) {
  if (who.kind === "field") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-forest/10 px-3 py-2 text-sm">
        <p className="text-charcoal">
          <span className="font-semibold">{who.memberName}</span>
          {teamName ? <span className="text-charcoal/70">, {teamName}</span> : null}
        </p>
        <GuardedLink href="/login" className={dayLinkClass} leavesDay>
          {MANAGER_SIGN_IN}
        </GuardedLink>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/60 px-3 py-2 text-sm ring-1 ring-charcoal/10">
      <p className="text-charcoal">
        Signed in as <span className="font-semibold">{who.name}</span>
      </p>
      <GuardedLink href="/" className={dayLinkClass} leavesDay>
        Staff area
      </GuardedLink>
    </div>
  );
}
