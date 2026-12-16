import {
  getDb,
  listActiveExpenseCategories,
  monthOf,
  PAID_WITH,
  PAID_WITH_WORDS,
  todaySA,
} from "@ace/core";
import Link from "next/link";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { backLinkClass, cardClass } from "../../../jobs/ui";
import { createMonthlyAction } from "../actions";
import { MonthlyForm } from "../monthly-form";

export default async function NewMonthlyExpensePage() {
  const actor = await toActor(await requireStaff(["OWNER"]));
  const categories = await listActiveExpenseCategories(getDb(), actor);
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <Link href="/expenses/monthly" className={backLinkClass}>
        Back to monthly expenses
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">Add a monthly expense</h1>
      <div className={cardClass}>
        <MonthlyForm
          action={createMonthlyAction}
          start={{
            name: "",
            supplier: "",
            categoryId: categories[0]?.id ?? "",
            amount: "",
            paidWith: "EFT",
            dayOfMonth: "1",
            startsMonth: monthOf(todaySA(new Date())),
            endsMonth: "",
            note: "",
          }}
          categories={categories.map((c) => ({ value: c.id, label: c.name }))}
          paidWith={PAID_WITH.map((p) => ({ value: p, label: PAID_WITH_WORDS[p] }))}
          startLocked={false}
        />
      </div>
    </div>
  );
}
