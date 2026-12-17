import { formatMonthLabel, formatZAR } from "@ace/core";
import Link from "next/link";
import { formatDate } from "@/lib/format";
import { removeImportedAgreementAction } from "../../customers/import-agreements/actions";

/** An agreement loaded from the spreadsheet: facts only. It was never a quote, so there is no document. */
export function ImportedAgreementView({
  id,
  reference,
  customer,
  propertyLabel,
  lines,
  billFromMonth,
  importedAt,
  state,
  canRemove,
  notice,
}: {
  id: string;
  reference: string;
  customer: { id: string; name: string };
  propertyLabel: string;
  lines: { id: string; description: string; amountCents: number | null }[];
  billFromMonth: Date | null;
  importedAt: Date;
  state: "current" | "replaced" | "removed";
  canRemove: boolean;
  notice: string | undefined;
}) {
  const WORDS = { current: "In force", replaced: "Replaced by a later quote", removed: "Removed" };
  return (
    <div className="mx-auto max-w-3xl">
      <Link
        href="/quotes"
        className="inline-flex min-h-10 items-center text-sm text-forest hover:underline"
      >
        ← Quotes
      </Link>
      <h1 className="mt-2 font-display text-2xl font-semibold text-forest">
        Imported agreement {reference}
      </h1>
      <p className="mt-1 text-charcoal">
        <Link href={`/customers/${customer.id}`} className="text-forest underline">
          {customer.name}
        </Link>{" "}
        <span className="text-sm text-charcoal/60">{propertyLabel}</span>
      </p>
      {notice ? (
        <p
          role="status"
          className="mt-4 rounded-lg bg-ochre/10 px-3 py-2 text-sm text-charcoal ring-1 ring-ochre/30"
        >
          {notice}
        </p>
      ) : null}

      <div className="mt-4 rounded-2xl bg-white/70 p-5 text-sm ring-1 ring-charcoal/10">
        <p className="font-semibold text-forest">{WORDS[state]}</p>
        <ul className="mt-2 space-y-1">
          {lines.map((l) => (
            <li key={l.id}>
              {l.description}: {formatZAR(l.amountCents ?? 0)} per month
            </li>
          ))}
        </ul>
        {billFromMonth ? (
          <p className="mt-2">
            First month billed here: {formatMonthLabel(billFromMonth.toISOString().slice(0, 7))}
          </p>
        ) : null}
        <p className="mt-1 text-charcoal/60">Imported on {formatDate(importedAt)}.</p>
        <p className="mt-3 text-charcoal/60">
          The client never sees this as a quote. To change the price, make a new quote for this
          property.
        </p>
      </div>

      {canRemove ? (
        <details className="mt-6 text-sm">
          <summary className="min-h-10 cursor-pointer font-semibold text-red-700">
            Remove this imported agreement
          </summary>
          <p className="mt-2 text-charcoal/70">
            Use this only for a mistake, before any invoice uses it. The property goes back on the
            import list.
          </p>
          <form action={removeImportedAgreementAction} className="mt-3">
            <input type="hidden" name="id" value={id} />
            <button type="submit" className="min-h-10 font-semibold text-red-700 underline">
              Yes, remove it
            </button>
          </form>
        </details>
      ) : null}
    </div>
  );
}
