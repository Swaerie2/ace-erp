import { getPortalDb } from "@ace/core";
import {
  getPortalHome,
  hasPortalProperties,
  listPortalStatementCustomers,
  type PortalScope,
} from "@ace/core/portal";
import type { Metadata } from "next";
import Link from "next/link";
import { fieldClass, secondaryButtonClass } from "@/components/form-classes";
import { SignedInShell } from "@/components/signed-in-shell";
import { requireSession } from "@/lib/session";
import { CustomerGroup } from "./home-groups";

export const metadata: Metadata = {
  title: "Your quotes from ACE Garden Services",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

/**
 * Whether the person pays for anything (and so has statements). A failed lookup never breaks the start page:
 * the Statements link is then left out, and only fixed words are logged.
 */
async function hasStatements(scope: PortalScope): Promise<boolean> {
  try {
    return (await listPortalStatementCustomers(getPortalDb(), scope)).length > 0;
  } catch {
    console.error("The statement accounts could not be checked, so the link was left out.");
    return false;
  }
}

/**
 * Whether the person has any property to show proof of service for. A failed lookup never breaks the start
 * page: the link is then left out, and only fixed words are logged.
 */
async function hasProof(scope: PortalScope): Promise<boolean> {
  try {
    return await hasPortalProperties(getPortalDb(), scope);
  } catch {
    console.error(
      "The properties could not be checked, so the proof of service link was left out.",
    );
    return false;
  }
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const session = await requireSession();
  const sp = await searchParams;
  // Trimmed and capped here; core caps it again and only uses it to filter names inside the scope.
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const home = await getPortalHome(getPortalDb(), session.scope, { q });
  const showStatements = await hasStatements(session.scope);
  const showProof = await hasProof(session.scope);
  // Collapsed by default when there are many groups.
  const open = home.groups.length <= 3;
  return (
    <SignedInShell>
      <nav aria-label="Your account" className="flex flex-wrap gap-2">
        <Link href="/invoices" prefetch={false} className={secondaryButtonClass}>
          Invoices
        </Link>
        {showStatements ? (
          <Link href="/statements" prefetch={false} className={secondaryButtonClass}>
            Statements
          </Link>
        ) : null}
        {showProof ? (
          <Link href="/proof" prefetch={false} className={secondaryButtonClass}>
            Proof of service
          </Link>
        ) : null}
      </nav>
      <h1 className="font-display text-2xl font-semibold text-forest">
        {home.hasManaged ? "My complexes" : "Your quotes"}
      </h1>
      {home.hasManaged ? (
        <form method="get" role="search" className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <label htmlFor="q" className="text-sm font-semibold text-charcoal">
              Search by complex name
            </label>
            <input
              id="q"
              name="q"
              type="search"
              maxLength={80}
              defaultValue={q}
              className={fieldClass}
            />
          </div>
          <button type="submit" className={secondaryButtonClass}>
            Search
          </button>
        </form>
      ) : null}
      {home.groups.length === 0 ? (
        <p className="text-charcoal/70">
          {q ? "No complex matches that name." : "There is nothing to show yet."}
        </p>
      ) : (
        home.groups.map((g) => (
          <CustomerGroup key={g.id} group={g} open={open} agencyView={home.hasManaged} />
        ))
      )}
    </SignedInShell>
  );
}
