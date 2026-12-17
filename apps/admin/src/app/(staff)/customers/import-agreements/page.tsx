import { addMonths, currentMonthSA, formatMonthLabel } from "@ace/core";
import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { AgreementImportForm } from "./import-form";

export default async function ImportAgreementsPage() {
  await requireStaff(["OWNER"]);
  const current = currentMonthSA();
  // Last month to 12 months ahead; next month is the usual switch-over choice.
  const months = Array.from({ length: 14 }, (_, i) => addMonths(current, i - 1)).map((value) => ({
    value,
    label: formatMonthLabel(value),
  }));
  return (
    <div className="mx-auto max-w-2xl">
      <Link href="/customers" className="text-sm text-forest hover:underline">
        ← Customers
      </Link>
      <h1 className="mt-2 font-display text-2xl font-semibold text-forest">
        Import monthly agreements
      </h1>
      <p className="mt-2 text-sm text-charcoal/70">
        For clients you already look after. Load your customers first. Nothing is sent to anyone,
        and nothing is saved until you confirm.
      </p>
      <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-charcoal">
        <li>
          {/* A file download, not a page: a plain link, not client-side navigation. */}
          <a
            href="/customers/import-agreements/download"
            download
            className="font-semibold text-forest underline"
          >
            Download your list
          </a>
          . It has every property that has no monthly agreement yet.
        </li>
        <li>
          Type the monthly price next to each. A description and a different first month are
          optional. Rows without a price are left alone.
        </li>
        <li>Choose the first month to bill, upload the file and check the preview.</li>
      </ol>
      <AgreementImportForm months={months} defaultMonth={addMonths(current, 1)} />
    </div>
  );
}
