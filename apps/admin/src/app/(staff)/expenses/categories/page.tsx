import { getDb, listAllExpenseCategories } from "@ace/core";
import { inputClass } from "@/components/auth-card";
import { CheckboxField, secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { EXPENSE_ERROR_NOTICES } from "@/lib/expense-notice";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../invoices/pending-button";
import { cardClass } from "../../jobs/ui";
import { ExpensesNav } from "../expenses-nav";
import { createCategoryAction, updateCategoryAction } from "./actions";

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...EXPENSE_ERROR_NOTICES,
  categoryAdded: { text: "The category is added.", ok: true },
  categorySaved: { text: "The category is saved.", ok: true },
};

export default async function ExpenseCategoriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const actor = await toActor(await requireStaff(["OWNER"]));
  const sp = await searchParams;
  const categories = await listAllExpenseCategories(getDb(), actor);
  const notice = noticeFor(first(sp.notice), NOTICES);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold text-forest">Expense categories</h1>
        <ExpensesNav current="categories" />
      </div>
      <Notice notice={notice} />
      <p className="text-sm text-charcoal/80">
        A category is never deleted. Switch it off and it can no longer be chosen; past expenses
        keep it.
      </p>

      <form action={createCategoryAction} className={`${cardClass} space-y-3`}>
        <h2 className="font-display text-lg font-semibold text-forest">Add a category</h2>
        <label className="block text-sm font-medium text-charcoal">
          Name
          <input name="name" type="text" required maxLength={60} className={inputClass} />
        </label>
        <CheckboxField label="A slip photo is needed" name="slipRequired" />
        <CheckboxField label="Ask how many litres" name="asksLitres" />
        <PendingButton
          label="Add category"
          pendingLabel="Adding..."
          className={secondaryButtonClass}
        />
      </form>

      <ul className="space-y-3">
        {categories.map((c) => (
          <li key={c.id}>
            <form
              action={updateCategoryAction}
              className={`${cardClass} space-y-3 ${c.active ? "" : "opacity-70"}`}
            >
              <input type="hidden" name="categoryId" value={c.id} />
              {c.active ? null : (
                <p className="text-sm font-semibold text-charcoal">Switched off</p>
              )}
              <label className="block text-sm font-medium text-charcoal">
                Name
                <input
                  name="name"
                  type="text"
                  defaultValue={c.name}
                  required
                  maxLength={60}
                  className={inputClass}
                />
              </label>
              <CheckboxField
                label="A slip photo is needed"
                name="slipRequired"
                defaultChecked={c.slipRequired}
              />
              <CheckboxField
                label="Ask how many litres"
                name="asksLitres"
                defaultChecked={c.asksLitres}
              />
              <CheckboxField label="Switched on" name="active" defaultChecked={c.active} />
              <PendingButton
                label="Save"
                pendingLabel="Saving..."
                className={secondaryButtonClass}
                ariaLabel={`Save ${c.name}`}
              />
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}
