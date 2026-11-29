import { formatZAR, getPortalDb } from "@ace/core";
import {
  PORTAL_INVOICES_PER_PAGE,
  listPortalInvoices,
  type PortalInvoiceGroup,
  type PortalInvoiceRow,
} from "@ace/core/portal";
import type { Metadata } from "next";
import Link from "next/link";
import { secondaryButtonClass } from "@/components/form-classes";
import { SignedInShell } from "@/components/signed-in-shell";
import { INVOICE_STATUS_LABELS, INVOICE_STATUS_STYLES, dueLabel } from "@/lib/invoice-display";
import { positiveInt } from "@/lib/search-params";
import { requireSession } from "@/lib/session";

// Titles and descriptions never hold customer details.
export const metadata: Metadata = {
  title: "Your invoices from ACE Garden Services",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

const MAX_PAGE = 10_000;
const linkClass = "inline-flex min-h-10 items-center text-sm font-semibold text-forest underline";

function InvoiceRow({ invoice }: { invoice: PortalInvoiceRow }) {
  const due = dueLabel(invoice.dueOn, invoice.status);
  return (
    <li>
      <Link
        href={`/invoices/${encodeURIComponent(invoice.id)}`}
        prefetch={false}
        className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg bg-cream/60 px-3 py-2 ring-1 ring-charcoal/10 hover:ring-forest/40"
      >
        <span className="min-w-0">
          <span className="block font-semibold text-forest">{invoice.reference}</span>
          <span className="block text-sm text-charcoal/70">
            {invoice.serviceMonthLabel ?? (invoice.kind === "ONCE_OFF" ? "Once-off" : "Monthly")}
          </span>
        </span>
        <span className="flex flex-wrap items-center justify-end gap-2 text-sm text-charcoal/70">
          <span className="text-right">
            <span className="block font-semibold text-charcoal">
              {formatZAR(invoice.totalCents)}
            </span>
            {invoice.paidCents > 0 && invoice.balanceCents > 0 ? (
              <span className="block">Still owed {formatZAR(invoice.balanceCents)}</span>
            ) : null}
            {due ? <span className="block">{due}</span> : null}
            {invoice.reportWaiting ? <span className="block">Payment reported</span> : null}
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${INVOICE_STATUS_STYLES[invoice.status]}`}
          >
            {INVOICE_STATUS_LABELS[invoice.status]}
          </span>
        </span>
      </Link>
    </li>
  );
}

function InvoiceGroup({
  group,
  agencyView,
  ownGroups,
}: {
  group: PortalInvoiceGroup;
  agencyView: boolean;
  /** How many of the listed groups are the person's own (not a managed complex). */
  ownGroups: number;
}) {
  // "Your own account" only names the one group that is theirs; with several, each keeps its own name.
  const title =
    agencyView && !group.managed
      ? ownGroups === 1
        ? "Your own account"
        : `${group.customerName} (your account)`
      : group.customerName;
  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-charcoal/10 sm:p-5">
      <h2 className="flex flex-wrap items-center gap-2 font-display text-lg font-semibold text-forest">
        <span className="min-w-0 break-words">{title}</span>
        {group.managed ? (
          <span className="rounded-full bg-forest/10 px-2.5 py-0.5 font-sans text-xs font-semibold text-forest">
            Complex
          </span>
        ) : null}
      </h2>
      <ul className="mt-3 space-y-2">
        {group.invoices.map((invoice) => (
          <InvoiceRow key={invoice.id} invoice={invoice} />
        ))}
      </ul>
    </section>
  );
}

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const session = await requireSession();
  const sp = await searchParams;
  const page = positiveInt(sp.page, MAX_PAGE) ?? 1;
  // The scope is enforced inside the query: only invoices the person may see are listed.
  const list = await listPortalInvoices(getPortalDb(), session.scope, { page });
  const agencyView = list.groups.some((g) => g.managed);
  const ownGroups = list.groups.filter((g) => !g.managed).length;
  const back = (
    <Link href="/" prefetch={false} className={linkClass}>
      Back to the start page
    </Link>
  );

  return (
    <SignedInShell>
      {back}
      <h1 className="font-display text-2xl font-semibold text-forest">Your invoices</h1>
      {list.groups.length === 0 ? (
        page === 1 ? (
          <p className="text-charcoal/70">You have no invoices yet.</p>
        ) : (
          <div className="space-y-2">
            <p className="text-charcoal/70">There are no more invoices to show.</p>
            <p>
              <Link href="/invoices" prefetch={false} className={linkClass}>
                Back to the newest invoices
              </Link>
            </p>
          </div>
        )
      ) : (
        <>
          {page === 1 ? (
            list.hasMore ? (
              <p className="text-sm text-charcoal/70">
                Showing the newest {PORTAL_INVOICES_PER_PAGE}.
              </p>
            ) : null
          ) : (
            <p className="text-sm text-charcoal/70">
              Showing older invoices (page {page}).{" "}
              <Link href="/invoices" prefetch={false} className={linkClass}>
                Back to the newest invoices
              </Link>
            </p>
          )}
          {list.groups.map((g) => (
            <InvoiceGroup
              key={g.customerId}
              group={g}
              agencyView={agencyView}
              ownGroups={ownGroups}
            />
          ))}
          {list.hasMore ? (
            <p>
              <Link
                href={`/invoices?page=${page + 1}`}
                prefetch={false}
                className={secondaryButtonClass}
              >
                Show more
              </Link>
            </p>
          ) : null}
        </>
      )}
    </SignedInShell>
  );
}
