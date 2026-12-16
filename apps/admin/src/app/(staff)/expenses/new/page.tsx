import {
  addDays,
  getDb,
  listActiveExpenseCategories,
  MANAGER_DAYS_BACK,
  PAID_WITH,
  PAID_WITH_WORDS,
  todaySA,
} from "@ace/core";
import Link from "next/link";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { backLinkClass, cardClass } from "../../jobs/ui";
import { ExpenseForm } from "../expense-form";

export default async function NewExpensePage() {
  const staff = await requireStaff(["OWNER", "MANAGER"]);
  const actor = await toActor(staff);
  const categories = await listActiveExpenseCategories(getDb(), actor);
  const today = todaySA(new Date());
  const owner = staff.role === "OWNER";

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <Link href="/expenses" className={backLinkClass}>
        Back to expenses
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">Log an expense</h1>
      <div className={cardClass}>
        <ExpenseForm
          categories={categories.map((c) => ({
            id: c.id,
            name: c.name,
            slipRequired: c.slipRequired,
            asksLitres: c.asksLitres,
          }))}
          paidWith={PAID_WITH.map((p) => ({ value: p, label: PAID_WITH_WORDS[p] }))}
          today={today}
          earliest={owner ? null : addDays(today, -MANAGER_DAYS_BACK)}
          owner={owner}
        />
      </div>
    </div>
  );
}
