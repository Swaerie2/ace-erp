"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { inputClass } from "@/components/auth-card";
import { FormMessage, secondaryButtonClass } from "@/components/form";
import { shrinkSlip } from "../shrink-slip";

const FAILED = "The slip could not be saved. Check your signal and try again.";

/** Adds or replaces the slip photo of one entry through /api/expenses/<id>/slip. */
export function SlipForm({ expenseId, hasSlip }: { expenseId: string; hasSlip: boolean }) {
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const file = new FormData(form).get("photo");
    if (!(file instanceof File) || file.size === 0) {
      setError("Choose a photo of the slip first.");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const data = new FormData();
      data.append("photo", await shrinkSlip(file), "slip.jpg");
      const response = await fetch(`/api/expenses/${expenseId}/slip`, {
        method: "POST",
        body: data,
        redirect: "manual",
      });
      const answer = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (response.ok && answer?.ok) {
        // This form stays on screen after the refresh, so clear it and let it be used again.
        form.reset();
        setBusy(false);
        router.replace(`/expenses/${expenseId}?notice=slipSaved`);
        router.refresh();
        return;
      }
      setError(answer?.error ?? FAILED);
    } catch (problem) {
      setError(problem instanceof Error && problem.message ? problem.message : FAILED);
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block text-sm font-medium text-charcoal">
        {hasSlip ? "Replace the slip photo" : "Add a slip photo"}
        <input name="photo" type="file" accept="image/*" className={inputClass} />
      </label>
      <FormMessage error={error} />
      <button
        type="submit"
        disabled={busy}
        className={`${secondaryButtonClass} disabled:opacity-60`}
      >
        {busy ? "Saving..." : hasSlip ? "Replace slip" : "Add slip"}
      </button>
    </form>
  );
}
