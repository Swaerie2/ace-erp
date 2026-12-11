import {
  proofDayLabel,
  type ProofCustomerGroup,
  type ProofJob,
  type ProofProperty,
} from "@ace/core/portal";
import Link from "next/link";
import { dayLabel } from "@/lib/invoice-display";

export const linkClass =
  "inline-flex min-h-10 items-center text-sm font-semibold text-forest underline";

export function JobRow({ job }: { job: ProofJob }) {
  return (
    <li>
      <Link
        href={`/proof/${encodeURIComponent(job.visitId)}`}
        prefetch={false}
        className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg bg-cream/60 px-3 py-2 ring-1 ring-charcoal/10 hover:ring-forest/40"
      >
        <span className="font-semibold text-forest">{dayLabel(job.date)}</span>
        <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 text-right text-sm text-charcoal/70">
          {job.someNotDone ? <span>Some work not done</span> : null}
          <span className="shrink-0 rounded-full bg-forest/10 px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-forest">
            Completed
          </span>
        </span>
      </Link>
    </li>
  );
}

function PropertyBlock({ property }: { property: ProofProperty }) {
  return (
    <div className="space-y-2">
      <h3 className="font-semibold text-charcoal">{property.label}</h3>
      {property.nextVisit ? (
        <p className="text-sm text-charcoal/70">Next visit: {proofDayLabel(property.nextVisit)}</p>
      ) : null}
      {property.jobs.length > 0 ? (
        <ul className="space-y-2">
          {property.jobs.map((job) => (
            <JobRow key={job.visitId} job={job} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-charcoal/70">No finished jobs yet.</p>
      )}
      {property.jobCount > property.jobs.length ? (
        <p>
          <Link
            href={`/proof/property/${encodeURIComponent(property.propertyId)}`}
            prefetch={false}
            className={linkClass}
          >
            See all {property.jobCount} jobs
          </Link>
        </p>
      ) : null}
    </div>
  );
}

export function ProofGroup({
  group,
  agencyView,
  ownGroups,
}: {
  group: ProofCustomerGroup;
  agencyView: boolean;
  /** How many of the listed groups are the person's own (not a managed complex). */
  ownGroups: number;
}) {
  // The same naming as the invoice list.
  const title =
    agencyView && !group.managed
      ? ownGroups === 1
        ? "Your own account"
        : `${group.customerName} (your account)`
      : group.customerName;
  return (
    <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-charcoal/10 sm:p-5">
      <h2 className="flex flex-wrap items-center gap-2 font-display text-lg font-semibold text-forest">
        <span className="min-w-0 break-words">{title}</span>
        {group.managed ? (
          <span className="rounded-full bg-forest/10 px-2.5 py-0.5 font-sans text-xs font-semibold text-forest">
            Complex
          </span>
        ) : null}
      </h2>
      {group.properties.map((p) => (
        <PropertyBlock key={p.propertyId} property={p} />
      ))}
    </section>
  );
}
