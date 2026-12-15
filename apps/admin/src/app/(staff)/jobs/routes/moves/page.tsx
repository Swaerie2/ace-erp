import {
  getCustomer,
  getDb,
  listMoves,
  MANAGEMENT,
  needsAttention,
  todaySA,
  type MoveRow,
} from "@ace/core";
import Link from "next/link";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { ROUTE_ERROR_NOTICES } from "@/lib/route-notice";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../../invoices/pending-button";
import { backLinkClass, primaryLinkClass, summaryClass } from "../../ui";
import { findImprovementsAction } from "./actions";
import { MoveCard, type MoveContact } from "./move-card";

/** Finding improvements simulates the standing week many times: allow more than the platform's short default. */
export const maxDuration = 120;

type Param = string | string[] | undefined;

/** The newest this many finished moves are listed under History. */
const HISTORY_LIMIT = 50;

/** A whole number from the address bar, or 0: nothing else is ever shown. */
function count(value: Param): number {
  const text = first(value);
  return text && /^\d{1,6}$/.test(text) ? Number(text) : 0;
}

const NOTICES: Record<string, NoticeText> = {
  none: { text: "No improvements found. The routes are already well arranged.", ok: true },
  talking: { text: "Saved. This move is now under To discuss.", ok: true },
  agreed: { text: "Saved. The client agreed, and the move can now be applied.", ok: true },
  applied: { text: "The move is applied. The round now runs on its new day and team.", ok: true },
  declined: {
    text: "Saved. The client said no, and this move will not be suggested again.",
    ok: true,
  },
  ...ROUTE_ERROR_NOTICES,
  busy: {
    text: "That took too long or clashed with another change. Try again in a moment.",
    ok: false,
  },
};

function foundNotice(n: number): NoticeText {
  return { text: `${n} ${n === 1 ? "suggestion" : "suggestions"} found.`, ok: true };
}

function Section({
  title,
  empty,
  children,
  hasItems,
}: {
  title: string;
  empty: string;
  hasItems: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold text-forest">{title}</h2>
      {hasItems ? (
        <ul className="space-y-3">{children}</ul>
      ) : (
        <p className="text-sm text-charcoal/70">{empty}</p>
      )}
    </section>
  );
}

export default async function RouteMovesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(MANAGEMENT);
  const actor = await toActor(staff);
  const sp = await searchParams;
  const db = getDb();
  const today = todaySA();

  const code = first(sp.notice);
  const notice = code === "found" ? foundNotice(count(sp.n)) : noticeFor(code, NOTICES);
  const capped = first(sp.capped) === "1";

  const moves = await listMoves(db, actor);
  const byStatus = (...statuses: MoveRow["status"][]) =>
    moves.filter((move) => statuses.includes(move.status));
  const suggested = byStatus("SUGGESTED");
  const toDiscuss = byStatus("TO_DISCUSS");
  const agreed = byStatus("AGREED");
  // Out of date after staff spoke to the client: shown on its own, above History, so it is not missed.
  const attention = moves.filter(needsAttention);
  const history = byStatus("APPLIED", "DECLINED", "OUT_OF_DATE")
    .filter((move) => !needsAttention(move))
    .slice(0, HISTORY_LIMIT);

  // The people to call, read for staff only and only for the moves being discussed. Nothing is stored.
  const contactsOf = new Map<string, MoveContact[]>();
  for (const customerId of new Set(toDiscuss.map((move) => move.customerId))) {
    const customer = await getCustomer(db, actor, customerId);
    contactsOf.set(
      customerId,
      (customer?.contacts ?? []).map((c) => ({ name: c.name, role: c.role, phone: c.phone })),
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-forest">Route moves</h1>
        <Link href="/jobs/routes" className={backLinkClass}>
          Back to routes
        </Link>
      </div>
      <p className="text-sm text-charcoal/70">
        Find improvements looks for rounds that would save driving or balance the teams by moving to
        another day or team. Nothing changes until you apply a move, and clients are never contacted
        by the system.
      </p>

      <form action={findImprovementsAction} className="flex flex-wrap items-center gap-3">
        <PendingButton
          label="Find improvements"
          pendingLabel="Looking..."
          className={primaryLinkClass}
        />
      </form>

      <Notice notice={notice} />
      {capped ? (
        <p className="text-xs text-charcoal/60">
          The search stopped early on a large set of rounds.
        </p>
      ) : null}

      <Section
        title="Suggestions"
        hasItems={suggested.length > 0}
        empty="There are no suggestions. Press Find improvements to look."
      >
        {suggested.map((move) => (
          <MoveCard key={move.id} move={move} today={today} />
        ))}
      </Section>

      <Section
        title="To discuss"
        hasItems={toDiscuss.length > 0}
        empty="Nothing to discuss with a client right now."
      >
        {toDiscuss.map((move) => (
          <MoveCard
            key={move.id}
            move={move}
            today={today}
            contacts={contactsOf.get(move.customerId) ?? []}
          />
        ))}
      </Section>

      <Section
        title="Agreed"
        hasItems={agreed.length > 0}
        empty="No agreed moves are waiting to be applied."
      >
        {agreed.map((move) => (
          <MoveCard key={move.id} move={move} today={today} />
        ))}
      </Section>

      {attention.length > 0 ? (
        <Section title="Needs attention" hasItems empty="">
          {attention.map((move) => (
            <MoveCard key={move.id} move={move} today={today} />
          ))}
        </Section>
      ) : null}

      <details className="rounded-2xl bg-white/70 ring-1 ring-charcoal/10">
        <summary className={summaryClass}>History ({history.length})</summary>
        <div className="p-4 pt-0">
          {history.length === 0 ? (
            <p className="text-sm text-charcoal/70">
              Nothing has been applied, declined or gone out of date yet.
            </p>
          ) : (
            <ul className="space-y-3">
              {history.map((move) => (
                <MoveCard key={move.id} move={move} today={today} />
              ))}
            </ul>
          )}
        </div>
      </details>
    </div>
  );
}
