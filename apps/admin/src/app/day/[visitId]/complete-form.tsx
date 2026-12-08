"use client";

import {
  SITE_NO_SIGN_REASON_LABELS,
  SITE_NO_SIGN_REASONS,
  type SiteNoSignReasonValue,
} from "@ace/core/jobs-client";
import { useId, useState } from "react";
import { completeAction } from "../actions";
import { bigButtonClass, sectionClass, sectionTitleClass } from "../_lib/ui";
import { useDayAction } from "../_lib/use-day-action";
import { DayError } from "./day-error";
import { usePhotoQueue } from "./photo-queue";
import { SignaturePad } from "./signature-pad";

const inputClass =
  "mt-1 block min-h-11 w-full rounded-lg border border-charcoal/20 bg-white px-3 py-2 text-charcoal";

function FieldError({ text }: { text: string | undefined }) {
  return text ? (
    <p role="alert" className="text-xs text-red-700">
      {text}
    </p>
  ) : null;
}

/**
 * The note, the team sign-off (the person holding the phone signs), the site sign-off (a typed name and
 * signature, or the reason there is none) and Complete. Complete stays off while a photo is still waiting.
 */
export function CompleteForm({ visitId, signerName }: { visitId: string; signerName: string }) {
  const { state, submit, pending } = useDayAction(completeAction);
  const { waiting } = usePhotoQueue();
  const [siteSigned, setSiteSigned] = useState<"" | "yes" | "no">("");
  const [reason, setReason] = useState<SiteNoSignReasonValue | "">("");
  const noteId = useId();
  const siteNameId = useId();
  const errors = state?.fieldErrors ?? {};

  return (
    <section className={sectionClass}>
      <h2 className={sectionTitleClass}>Sign off and complete</h2>
      <form onSubmit={submit} className="mt-3 space-y-5">
        <input type="hidden" name="visitId" value={visitId} />
        <div>
          <label htmlFor={noteId} className="block text-sm font-medium text-charcoal">
            Note for the report (optional)
          </label>
          <textarea
            id={noteId}
            name="note"
            rows={3}
            maxLength={1000}
            aria-invalid={errors.note ? true : undefined}
            className={inputClass}
          />
          <FieldError text={errors.note} />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-charcoal">
            Team sign-off: <span className="font-semibold">{signerName}</span>
          </legend>
          <SignaturePad
            name="teamSignature"
            label={`Signature of ${signerName}`}
            error={errors.teamSignature}
          />
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-charcoal">Site sign-off</legend>
          <div className="grid gap-2">
            {(
              [
                ["yes", "Someone on site signs"],
                ["no", "No site signature"],
              ] as const
            ).map(([value, words]) => (
              <label
                key={value}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg bg-white px-3 ring-1 ring-charcoal/15"
              >
                <input
                  type="radio"
                  name="siteSigned"
                  value={value}
                  checked={siteSigned === value}
                  onChange={() => setSiteSigned(value)}
                  className="h-5 w-5"
                />
                <span className="text-sm text-charcoal">{words}</span>
              </label>
            ))}
          </div>
          <FieldError text={errors.siteSigned} />

          {siteSigned === "yes" ? (
            <div className="space-y-3">
              <div>
                <label htmlFor={siteNameId} className="block text-sm font-medium text-charcoal">
                  Name of the person signing
                </label>
                <input
                  id={siteNameId}
                  name="siteName"
                  maxLength={80}
                  autoComplete="off"
                  aria-invalid={errors.siteName ? true : undefined}
                  className={inputClass}
                />
                <FieldError text={errors.siteName} />
              </div>
              <SignaturePad
                name="siteSignature"
                label="Signature of the person on site"
                error={errors.siteSignature}
              />
            </div>
          ) : null}

          {siteSigned === "no" ? (
            <div className="grid gap-2">
              {SITE_NO_SIGN_REASONS.map((value) => (
                <label
                  key={value}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg bg-white px-3 ring-1 ring-charcoal/15"
                >
                  <input
                    type="radio"
                    name="siteReason"
                    value={value}
                    checked={reason === value}
                    onChange={() => setReason(value)}
                    className="h-5 w-5"
                  />
                  <span className="text-sm text-charcoal">{SITE_NO_SIGN_REASON_LABELS[value]}</span>
                </label>
              ))}
              <FieldError text={errors.siteReason} />
            </div>
          ) : null}
        </fieldset>

        <DayError state={state} />
        {waiting > 0 ? (
          <p role="status" className="text-sm text-ochre">
            {waiting === 1
              ? "1 photo is still on its way. Complete works once it has arrived."
              : `${waiting} photos are still on their way. Complete works once they have arrived.`}
          </p>
        ) : null}
        <button type="submit" disabled={pending || waiting > 0} className={bigButtonClass}>
          {pending ? "Completing…" : "Complete"}
        </button>
      </form>
    </section>
  );
}
