"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { buttonClass, inputClass } from "@/components/auth-card";
import { FormMessage } from "@/components/form";
import { shrinkProblem, shrinkSlip, SIGNED_OUT } from "./shrink-slip";

export type CategoryChoice = {
  id: string;
  name: string;
  slipRequired: boolean;
  asksLitres: boolean;
};

const label = "block text-sm font-medium text-charcoal";
const hint = "mt-1 block text-xs font-normal text-charcoal/60";
const FAILED = "The expense could not be saved. Check your signal and try again.";
const PHOTO = "That photo could not be read. Take it again.";

const noSubscription = () => () => undefined;

/**
 * Log an expense on a phone. Sends the boxes and the shrunk slip to /api/expenses; core checks everything
 * again. A slip category shows that a slip is needed; a litres category shows the litres box.
 */
export function ExpenseForm({
  categories,
  paidWith,
  today,
  earliest,
  owner,
}: {
  categories: CategoryChoice[];
  paidWith: { value: string; label: string }[];
  today: string;
  /** The earliest date allowed (null for the owner: any past date). */
  earliest: string | null;
  owner: boolean;
}) {
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  // The button stays off until this component is live, so a tap before then cannot reach the browser's own
  // submit (which would not run the handler below). False on the server and while hydrating.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const category = categories.find((c) => c.id === categoryId);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const data = new FormData(event.currentTarget);
    const file = data.get("photo");
    data.delete("photo");
    if (file instanceof File && file.size > 0) {
      try {
        data.append("photo", await shrinkSlip(file), "slip.jpg");
      } catch (problem) {
        setError(shrinkProblem(problem, PHOTO));
        setBusy(false);
        return;
      }
    }
    try {
      const response = await fetch("/api/expenses", {
        method: "POST",
        body: data,
        redirect: "manual",
      });
      if (response.type === "opaqueredirect") {
        setError(SIGNED_OUT);
        setBusy(false);
        return;
      }
      const answer = (await response.json().catch(() => null)) as {
        ok?: boolean;
        id?: string;
        error?: string;
      } | null;
      if (response.ok && answer?.ok && answer.id) {
        router.replace(`/expenses/${answer.id}?notice=logged`);
        router.refresh();
        return;
      }
      // Not JSON: the sign-in page or a gateway answered, so the staff sign-in has ended.
      setError(answer ? (answer.error ?? FAILED) : SIGNED_OUT);
    } catch {
      setError(FAILED);
    }
    setBusy(false);
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-4">
      <label className={label}>
        Category
        <select
          name="categoryId"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          required
          className={inputClass}
        >
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        Amount (rand)
        <input name="amount" type="text" inputMode="decimal" required className={inputClass} />
        <span className={hint}>For example 650.00</span>
      </label>
      <label className={label}>
        Date
        <input
          name="spentOn"
          type="date"
          defaultValue={today}
          max={today}
          min={earliest ?? undefined}
          required
          className={inputClass}
        />
      </label>
      <label className={label}>
        Supplier
        <input name="supplier" type="text" required maxLength={120} className={inputClass} />
        <span className={hint}>The shop or business you paid.</span>
      </label>
      <label className={label}>
        Paid with
        <select name="paidWith" defaultValue="CARD" required className={inputClass}>
          {paidWith.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      {category?.asksLitres ? (
        <label className={label}>
          Litres
          <input name="litres" type="text" inputMode="decimal" required className={inputClass} />
          <span className={hint}>For example 45.5</span>
        </label>
      ) : null}
      <label className={label}>
        Slip photo{category?.slipRequired ? " (needed for this category)" : " (if you have one)"}
        <input name="photo" type="file" accept="image/*" className={inputClass} />
        <span className={hint}>Take a photo of the slip or choose one from your phone.</span>
      </label>
      <label className={label}>
        Note
        <textarea name="note" rows={3} maxLength={500} className={inputClass} />
        {owner && category?.slipRequired ? (
          <span className={hint}>No slip? Type the reason here.</span>
        ) : null}
      </label>
      <FormMessage error={error} />
      <button
        type="submit"
        disabled={busy || !hydrated}
        className={`${buttonClass} w-full disabled:opacity-60`}
      >
        {busy ? "Saving..." : "Save expense"}
      </button>
    </form>
  );
}
