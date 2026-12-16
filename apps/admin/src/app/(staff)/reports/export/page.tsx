import { EXPORT_FILES, EXPORT_KINDS, EXPORT_NOTES, pickExportRange, todaySA } from "@ace/core";
import Link from "next/link";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { cardClass, formatFullDay } from "../../jobs/ui";

type Param = string | string[] | undefined;

export default async function ExportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  await requireStaff(["OWNER"]);
  const sp = await searchParams;
  const today = todaySA();
  const { range, message } = pickExportRange(first(sp.from), first(sp.to), today);
  const query = new URLSearchParams({ from: range.from, to: range.to }).toString();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <p className="text-sm">
          <Link href="/reports" className="font-semibold text-forest underline">
            Back to Reports
          </Link>
        </p>
        <h1 className="font-display text-2xl font-semibold text-forest">
          Download for your accountant
        </h1>
        <p className="text-sm text-charcoal/70">
          Pick the dates, then download each file. The files open in Excel or any spreadsheet.
          Nothing here changes anything. {EXPORT_NOTES.statuses}
        </p>
        <form method="get" action="/reports/export" className="flex flex-wrap items-end gap-2">
          <label className="block text-sm font-medium text-charcoal">
            From
            <input
              type="date"
              name="from"
              defaultValue={range.from}
              max={today}
              required
              className={`${inputClass} min-h-10`}
            />
          </label>
          <label className="block text-sm font-medium text-charcoal">
            To
            <input
              type="date"
              name="to"
              defaultValue={range.to}
              max={today}
              required
              className={`${inputClass} min-h-10`}
            />
          </label>
          <button type="submit" className={secondaryButtonClass}>
            Use these dates
          </button>
        </form>
        {message ? (
          <p
            role="status"
            className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200"
          >
            {message}
          </p>
        ) : null}
        <p className="text-sm text-charcoal/70">
          The range can be up to a year long and cannot end after today.
        </p>
      </div>

      <section aria-labelledby="files-heading" className={`${cardClass} space-y-4`}>
        <h2 id="files-heading" className="font-display text-lg font-semibold text-forest">
          Files for {formatFullDay(range.from)} to {formatFullDay(range.to)}
        </h2>
        <ul className="space-y-4">
          {EXPORT_KINDS.map((kind) => (
            <li key={kind} className="flex flex-wrap items-center justify-between gap-3">
              <div className="max-w-md">
                <p className="font-semibold text-charcoal">{EXPORT_FILES[kind].title}</p>
                <p className="text-sm text-charcoal/70">{EXPORT_FILES[kind].description}</p>
              </div>
              {/* A plain link, not next/link: the answer is a file to save, not a page. */}
              <a href={`/reports/export/${kind}?${query}`} className={secondaryButtonClass}>
                Download
                <span className="sr-only"> the {EXPORT_FILES[kind].title.toLowerCase()} file</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="text-sm font-medium text-charcoal">{EXPORT_NOTES.staffPay}</p>
      </section>
    </div>
  );
}
