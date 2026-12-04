import {
  DomainError,
  defaultStatementPeriod,
  getPortalDb,
  statementPeriodProblem,
  todaySA,
} from "@ace/core";
import {
  getPortalStatement,
  listPortalStatementCustomers,
  type PortalStatement,
} from "@ace/core/portal";
import { StatementDocumentView } from "@ace/ui/invoice-document";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { fieldClass, secondaryButtonClass } from "@/components/form-classes";
import { SignedInShell } from "@/components/signed-in-shell";
import { logoSrc as readLogoSrc } from "@/lib/logo";
import { first } from "@/lib/search-params";
import { requireSession } from "@/lib/session";

// Titles and descriptions never hold customer details.
export const metadata: Metadata = {
  title: "Your statement from ACE Garden Services",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

type Param = string | string[] | undefined;

const linkClass = "inline-flex min-h-10 items-center text-sm font-semibold text-forest underline";
const INVALID_DATE = "Choose a valid date.";

/**
 * Core's period problem, placed next to the box it is about: a bad date on its own box, an end before the
 * start (or a period that is too long) on the "To" box.
 */
function periodErrors(from: string, to: string): { from?: string; to?: string } | null {
  const problem = statementPeriodProblem(from, to);
  if (!problem) return null;
  // A one-day period has no problem exactly when the date itself is valid.
  const fromBad = statementPeriodProblem(from, from) !== null;
  const toBad = statementPeriodProblem(to, to) !== null;
  if (fromBad || toBad) {
    return { ...(fromBad ? { from: INVALID_DATE } : {}), ...(toBad ? { to: INVALID_DATE } : {}) };
  }
  return { to: problem };
}

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  return message ? (
    <span id={id} role="alert" className="mt-1 block text-sm font-normal text-red-700">
      {message}
    </span>
  ) : null;
}

export default async function StatementsPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: Param; from?: Param; to?: Param }>;
}) {
  const session = await requireSession();
  const sp = await searchParams;
  const db = getPortalDb();
  // Only the person's own paying customers: a complex seen through its agency is never listed.
  const customers = await listPortalStatementCustomers(db, session.scope);
  const back = (
    <Link href="/" prefetch={false} className={linkClass}>
      Back to the start page
    </Link>
  );

  if (customers.length === 0) {
    return (
      <SignedInShell>
        {back}
        <h1 className="font-display text-2xl font-semibold text-forest">Statements</h1>
        <p className="text-charcoal/70">
          A statement is for the client who pays the invoices. There is no statement to show for you
          yet.
        </p>
        <p>
          <Link href="/invoices" prefetch={false} className={linkClass}>
            See your invoices
          </Link>
        </p>
      </SignedInShell>
    );
  }

  // A customer named in the address must be a valid id among the person's paying customers.
  const asked = first(sp.customer);
  let customerId = customers[0]!.id;
  if (asked !== undefined) {
    const parsed = z.uuid().safeParse(asked);
    const match = parsed.success
      ? customers.find((c) => c.id === parsed.data.toLowerCase())
      : undefined;
    if (!match) notFound();
    customerId = match.id;
  }

  const fallback = defaultStatementPeriod(todaySA());
  const from = first(sp.from) ?? fallback.from;
  const to = first(sp.to) ?? fallback.to;
  const errors = periodErrors(from, to);
  let statement: PortalStatement | null = null;
  let problem: string | null = null;
  if (!errors) {
    try {
      statement = await getPortalStatement(db, session.scope, customerId, { from, to });
    } catch (error) {
      // The period was checked above, so a plain sentence from core here is about the statement itself
      // (for example an invoice whose saved details cannot be read): shown as a general alert.
      if (!(error instanceof DomainError)) throw error;
      problem = error.message;
    }
    if (!statement && !problem) notFound();
  }
  const logoSrc = statement ? await readLogoSrc() : null;
  // Built only from values checked above: a valid id from the list and two valid dates.
  const pdfHref = statement
    ? `/statements/${encodeURIComponent(customerId)}/pdf?${new URLSearchParams({ from, to })}`
    : null;

  return (
    <SignedInShell>
      {back}
      <h1 className="font-display text-2xl font-semibold text-forest">Your statement</h1>
      <form method="get" className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-charcoal/10">
        {customers.length > 1 ? (
          <div>
            <label htmlFor="customer" className="text-sm font-semibold text-charcoal">
              Account
            </label>
            <select id="customer" name="customer" defaultValue={customerId} className={fieldClass}>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.number})
                </option>
              ))}
            </select>
          </div>
        ) : (
          <input type="hidden" name="customer" value={customerId} />
        )}
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1 basis-36">
            <label htmlFor="from" className="text-sm font-semibold text-charcoal">
              From
            </label>
            <input
              id="from"
              type="date"
              name="from"
              defaultValue={from}
              required
              aria-invalid={errors?.from ? true : undefined}
              aria-describedby={errors?.from ? "from-error" : undefined}
              className={fieldClass}
            />
            <FieldError id="from-error" message={errors?.from} />
          </div>
          <div className="min-w-0 flex-1 basis-36">
            <label htmlFor="to" className="text-sm font-semibold text-charcoal">
              To
            </label>
            <input
              id="to"
              type="date"
              name="to"
              defaultValue={to}
              required
              aria-invalid={errors?.to ? true : undefined}
              aria-describedby={errors?.to ? "to-error" : undefined}
              className={fieldClass}
            />
            <FieldError id="to-error" message={errors?.to} />
          </div>
        </div>
        <button type="submit" className={secondaryButtonClass}>
          Show statement
        </button>
      </form>
      {problem ? (
        // Not about a date box: the period was fine, but the statement itself could not be built.
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200"
        >
          {problem}
        </p>
      ) : null}
      {statement && pdfHref ? (
        <>
          <p>
            <a href={pdfHref} className={linkClass}>
              Download a PDF copy
            </a>
          </p>
          <div className="min-w-0 overflow-x-auto">
            <StatementDocumentView doc={statement.doc} logoSrc={logoSrc} />
          </div>
        </>
      ) : null}
    </SignedInShell>
  );
}
