import {
  countWaitingReports,
  getDb,
  inTx,
  MANAGEMENT,
  runAttendanceCleanup,
  runDailyCleanup,
  supabaseAttendanceStorage,
  supabasePhotoStorage,
  type Actor,
} from "@ace/core";
import Link from "next/link";
import { after } from "next/server";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { signOut } from "../login/actions";

/**
 * How many "I have paid" reports are waiting, for the badge on Payments. Owner and manager only. A failed
 * count never breaks the page: the badge is simply left off (a fixed phrase is logged, nothing else).
 */
async function waitingReportCount(actor: Actor | null): Promise<number> {
  if (actor === null) return 0;
  try {
    return await countWaitingReports(getDb(), actor);
  } catch {
    console.error("The waiting payment reports could not be counted.");
    return 0;
  }
}

/**
 * Once the page has gone to an owner or manager: the daily clean-up of old job photos and of old attendance
 * selfies (each runs at most once a day and is one quick read otherwise). It never breaks the page; a failure logs fixed words only (never
 * the error, which may hold a storage key).
 */
function cleanUpLater(actor: Actor): void {
  try {
    after(async () => {
      try {
        await runDailyCleanup({ runTx: inTx, storage: supabasePhotoStorage() }, actor);
      } catch {
        console.error("The daily job photo clean-up could not run.");
      }
      try {
        await runAttendanceCleanup({ runTx: inTx, storage: supabaseAttendanceStorage() }, actor);
      } catch {
        console.error("The daily attendance selfie clean-up could not run.");
      }
    });
  } catch {
    console.error("The daily job photo clean-up could not be scheduled.");
  }
}

// The layout gives every staff page the same header. It is NOT the security check:
// each page and action calls requireStaff() itself.
export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  // The actor is worked out now: the request's details cannot be read inside after() in a layout.
  const actor = MANAGEMENT.includes(staff.role) ? await toActor(staff) : null;
  const waiting = await waitingReportCount(actor);
  if (actor !== null) cleanUpLater(actor);
  return (
    <div className="min-h-screen">
      <header className="border-b border-charcoal/10 bg-white/60">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <nav className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm font-semibold">
            <span className="font-display text-forest">ACE</span>
            <Link href="/customers" className="text-charcoal/80 hover:text-forest">
              Customers
            </Link>
            {MANAGEMENT.includes(staff.role) ? (
              <Link href="/jobs" className="text-charcoal/80 hover:text-forest">
                Jobs
              </Link>
            ) : null}
            <Link href="/day" className="text-charcoal/80 hover:text-forest">
              My day
            </Link>
            {MANAGEMENT.includes(staff.role) ? (
              <Link href="/quotes" className="text-charcoal/80 hover:text-forest">
                Quotes
              </Link>
            ) : null}
            {MANAGEMENT.includes(staff.role) ? (
              <>
                <Link href="/invoices" className="text-charcoal/80 hover:text-forest">
                  Invoices
                </Link>
                <Link
                  href="/payments"
                  className="inline-flex items-center gap-1.5 text-charcoal/80 hover:text-forest"
                >
                  Payments
                  {waiting > 0 ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="inline-flex min-w-5 items-center justify-center rounded-full bg-forest px-1.5 text-xs font-semibold leading-5 text-cream"
                      >
                        {waiting > 99 ? "99+" : waiting}
                      </span>
                      <span className="sr-only">
                        {waiting} payment {waiting === 1 ? "report" : "reports"} waiting
                      </span>
                    </>
                  ) : null}
                </Link>
                <Link href="/statements" className="text-charcoal/80 hover:text-forest">
                  Statements
                </Link>
              </>
            ) : null}
            {MANAGEMENT.includes(staff.role) ? (
              <Link href="/services" className="text-charcoal/80 hover:text-forest">
                Services
              </Link>
            ) : null}
            {MANAGEMENT.includes(staff.role) ? (
              <Link href="/attendance" className="text-charcoal/80 hover:text-forest">
                Attendance
              </Link>
            ) : null}
            {staff.role === "OWNER" ? (
              <Link href="/wages" className="text-charcoal/80 hover:text-forest">
                Wages
              </Link>
            ) : null}
            {staff.role === "OWNER" ? (
              <Link href="/reports" className="text-charcoal/80 hover:text-forest">
                Reports
              </Link>
            ) : null}
            {staff.role === "OWNER" ? (
              <Link href="/settings/quote-wording" className="text-charcoal/80 hover:text-forest">
                Quote wording
              </Link>
            ) : null}
            {staff.role === "OWNER" ? (
              <Link href="/settings/invoices" className="text-charcoal/80 hover:text-forest">
                Invoice settings
              </Link>
            ) : null}
            {staff.role === "OWNER" ? (
              <Link href="/settings/company" className="text-charcoal/80 hover:text-forest">
                Company profile
              </Link>
            ) : null}
            {staff.role === "OWNER" ? (
              <Link href="/settings/jobs" className="text-charcoal/80 hover:text-forest">
                Job settings
              </Link>
            ) : null}
            {staff.role === "OWNER" ? (
              <Link href="/settings/routes" className="text-charcoal/80 hover:text-forest">
                Route settings
              </Link>
            ) : null}
          </nav>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-charcoal/60 sm:inline">
              {staff.name} ({staff.role.toLowerCase()})
            </span>
            <form action={signOut}>
              <button
                type="submit"
                className="rounded-full border border-forest/30 px-4 py-1.5 font-display text-xs font-semibold text-forest hover:bg-forest hover:text-cream"
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-5xl px-4 py-8">{children}</div>
    </div>
  );
}
