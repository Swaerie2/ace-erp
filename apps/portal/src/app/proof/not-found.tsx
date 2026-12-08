import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "This job report is not available",
  robots: { index: false, follow: false },
};

// Shown when notFound() is called in proof/[visitId] or proof/property/[propertyId]:
// the nearest parent not-found boundary handles both.
export default function ProofNotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10 text-center">
      <p className="text-xs font-semibold tracking-[0.18em] text-ochre uppercase">
        ACE Garden Services
      </p>
      <h1 className="mt-3 font-display text-3xl font-semibold text-forest">
        This job report is not available
      </h1>
      <p className="mt-4 text-charcoal/70">
        Please check the link, or contact ACE Garden Services if you think this is a mistake.
      </p>
      <p className="mt-6">
        <Link
          href="/proof"
          prefetch={false}
          className="inline-flex min-h-11 items-center font-semibold text-forest underline"
        >
          Back to proof of service
        </Link>
      </p>
    </main>
  );
}
