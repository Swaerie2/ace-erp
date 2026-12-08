import { getPortalDb } from "@ace/core";
import { listPortalProof } from "@ace/core/portal";
import type { Metadata } from "next";
import Link from "next/link";
import { SignedInShell } from "@/components/signed-in-shell";
import { requireSession } from "@/lib/session";
import { ProofGroup, linkClass } from "./proof-groups";

// Titles and descriptions never hold customer details.
export const metadata: Metadata = {
  title: "Proof of service from ACE Garden Services",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

export default async function ProofPage() {
  const session = await requireSession();
  // The scope is enforced inside the query: only the person's own and managed properties are listed.
  const proof = await listPortalProof(getPortalDb(), session.scope);
  const agencyView = proof.groups.some((g) => g.managed);
  const ownGroups = proof.groups.filter((g) => !g.managed).length;
  return (
    <SignedInShell>
      <Link href="/" prefetch={false} className={linkClass}>
        Back to the start page
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">Proof of service</h1>
      {proof.groups.length === 0 ? (
        <p className="text-charcoal/70">
          No finished jobs yet. Your job reports will appear here after each visit.
        </p>
      ) : (
        proof.groups.map((g) => (
          <ProofGroup key={g.customerId} group={g} agencyView={agencyView} ownGroups={ownGroups} />
        ))
      )}
    </SignedInShell>
  );
}
