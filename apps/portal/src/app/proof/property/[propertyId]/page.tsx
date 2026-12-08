import { getPortalDb } from "@ace/core";
import { listPortalPropertyJobs } from "@ace/core/portal";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { secondaryButtonClass } from "@/components/form-classes";
import { SignedInShell } from "@/components/signed-in-shell";
import { positiveInt } from "@/lib/search-params";
import { requireSession } from "@/lib/session";
import { JobRow, linkClass } from "../../proof-groups";

// Titles and descriptions never hold customer details.
export const metadata: Metadata = {
  title: "Proof of service from ACE Garden Services",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

const MAX_PAGE = 10_000;

export default async function ProofPropertyPage({
  params,
  searchParams,
}: {
  params: Promise<{ propertyId: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const session = await requireSession();
  const { propertyId } = await params;
  const sp = await searchParams;
  const page = positiveInt(sp.page, MAX_PAGE) ?? 1;
  // The scope is enforced inside the query: a property that is not the person's (or a malformed id) is null.
  const list = await listPortalPropertyJobs(getPortalDb(), session.scope, propertyId, { page });
  if (!list) notFound();
  const self = `/proof/property/${encodeURIComponent(list.propertyId)}`;
  return (
    <SignedInShell>
      <Link href="/proof" prefetch={false} className={linkClass}>
        Back to proof of service
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">{list.label}</h1>
      <p className="text-charcoal/70">{list.customerName}</p>
      {list.jobs.length === 0 ? (
        <p className="text-charcoal/70">
          {page === 1 ? "No finished jobs yet." : "There are no more jobs to show."}
        </p>
      ) : (
        <ul className="space-y-2">
          {list.jobs.map((job) => (
            <JobRow key={job.visitId} job={job} />
          ))}
        </ul>
      )}
      {page > 1 ? (
        <p>
          <Link href={self} prefetch={false} className={linkClass}>
            Back to the newest jobs
          </Link>
        </p>
      ) : null}
      {list.hasMore ? (
        <p>
          <Link href={`${self}?page=${page + 1}`} prefetch={false} className={secondaryButtonClass}>
            Show more
          </Link>
        </p>
      ) : null}
    </SignedInShell>
  );
}
