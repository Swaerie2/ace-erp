import {
  formatCustomerNumber,
  formatDateSA,
  getCustomer,
  getDb,
  listCustomers,
  listOnceOffChoices,
  listTeams,
  MANAGEMENT,
  todaySA,
} from "@ace/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { CustomerSearchForm, searchItems } from "@/components/customer-search";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { backLinkClass } from "../ui";
import { NewJobForm, type QuoteChoice } from "./new-job-form";

type Param = string | string[] | undefined;

function Heading() {
  return (
    <>
      <Link href="/jobs" className={backLinkClass}>
        ← Jobs
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">Add a job</h1>
    </>
  );
}

export default async function NewJobPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: Param; property?: Param; q?: Param }>;
}) {
  const staff = await requireStaff(MANAGEMENT); // every page starts with this
  const sp = await searchParams;
  const actor = await toActor(staff);
  const db = getDb();
  const picked = z.uuid().safeParse(first(sp.customer));

  if (!picked.success) {
    const q = (first(sp.q) ?? "").trim().slice(0, 100);
    const found = q ? await listCustomers(db, actor, { q, pageSize: 20 }) : null;
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Heading />
        <p className="text-sm text-charcoal/70">Find the customer the job is for.</p>
        <CustomerSearchForm
          basePath="/jobs/new"
          param="customer"
          q={q}
          items={found ? searchItems(found.items) : null}
        />
      </div>
    );
  }

  const customer = await getCustomer(db, actor, picked.data);
  if (!customer) notFound();
  const customerLine = (
    <p className="text-sm text-charcoal/70">
      <span className="break-words font-semibold text-charcoal">{customer.displayName}</span>{" "}
      {formatCustomerNumber(customer.number)}.{" "}
      <Link href="/jobs/new" className="text-forest underline">
        Choose another customer
      </Link>
    </p>
  );

  if (customer.status === "ARCHIVED" || customer.anonymisedAt) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Heading />
        {customerLine}
        <p className="text-sm text-charcoal/70">
          This customer is archived or anonymised, so no job can be added.
        </p>
      </div>
    );
  }

  const properties = customer.properties;
  const wanted = first(sp.property);
  const property =
    properties.find((p) => p.id === wanted) ?? (properties.length === 1 ? properties[0] : null);

  if (!property) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Heading />
        {customerLine}
        {properties.length === 0 ? (
          <p className="text-sm text-charcoal/70">
            This customer has no property yet.{" "}
            <Link
              href={`/customers/${customer.id}?tab=properties&add=1`}
              className="text-forest underline"
            >
              Add a property
            </Link>
          </p>
        ) : (
          <>
            <h2 className="font-display text-lg font-semibold text-forest">Choose the property</h2>
            <ul className="divide-y divide-charcoal/10 rounded-2xl bg-white/70 ring-1 ring-charcoal/10">
              {properties.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/jobs/new?customer=${customer.id}&property=${p.id}`}
                    className="flex min-h-10 flex-col justify-center px-4 py-3 hover:bg-cream/60"
                  >
                    <span className="break-words font-semibold text-forest">{p.label}</span>
                    <span className="break-words text-xs text-charcoal/60">
                      {[p.addressLine1, p.suburb].filter(Boolean).join(", ")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  }

  const teams = (await listTeams(db, actor)).map((t) => ({ value: t.id, label: t.name }));
  const quotes: QuoteChoice[] = (await listOnceOffChoices(db, actor, property.id)).map((q) => ({
    id: q.quoteId,
    label: [q.reference ?? "Quote", q.acceptedAt ? `accepted ${formatDateSA(q.acceptedAt)}` : null]
      .filter(Boolean)
      .join(", "),
    lines: q.lines,
  }));

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Heading />
      {customerLine}
      <p className="text-sm text-charcoal/70">
        Property: <span className="break-words font-semibold text-charcoal">{property.label}</span>
        {properties.length > 1 ? (
          <>
            {". "}
            <Link href={`/jobs/new?customer=${customer.id}`} className="text-forest underline">
              Choose another property
            </Link>
          </>
        ) : null}
      </p>
      {teams.length === 0 ? (
        <p className="text-sm text-charcoal/70">
          There is no team yet.{" "}
          <Link href="/jobs/teams" className="text-forest underline">
            Add a team
          </Link>{" "}
          first.
        </p>
      ) : (
        <NewJobForm
          propertyId={property.id}
          backHref="/jobs"
          teams={teams}
          quotes={quotes}
          today={todaySA()}
        />
      )}
    </div>
  );
}
