"use client";

import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { useRef, useState, useTransition } from "react";
import { buttonClass, inputClass } from "@/components/auth-card";
import { createInvoiceLinkAction } from "../actions";

/** One choice in the picker. The phone number itself never comes to the browser: only its last digits. */
export type WhatsAppContact = {
  id: string;
  /** Name, and role when there is one, plus the last digits of the number so two people can be told apart. */
  label: string;
  status: "ok" | "no-permission" | "no-number";
};

const STATUS_TEXT: Record<WhatsAppContact["status"], string> = {
  ok: "OK to message",
  "no-permission": "No WhatsApp permission yet: tick it on the contact",
  "no-number": "No usable cell number",
};

/**
 * The "Send on WhatsApp" button for one issued invoice. The server makes the private link and the message and
 * sends back only the WhatsApp address, which this opens in a new tab: the staff member presses send there.
 * The address is kept only in this component (never logged or put in the page address).
 */
export function WhatsAppBlock({
  invoiceId,
  contacts,
  blockedReason,
}: {
  invoiceId: string;
  contacts: WhatsAppContact[];
  /** A plain reason nothing can be sent right now (for example the invoice is fully paid), or null. */
  blockedReason: string | null;
}) {
  const firstReady = contacts.find((c) => c.status === "ok") ?? contacts[0];
  const [contactId, setContactId] = useState(firstReady?.id ?? "");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [nonce, setNonce] = useState<number | undefined>(undefined);
  const busy = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, nonce);

  const chosen = contacts.find((c) => c.id === contactId);
  const ready = chosen?.status === "ok" && blockedReason === null;

  function send(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy.current) return; // a double tap must not make two links
    busy.current = true;
    setError(null);
    setFallbackUrl(null);
    // The new tab is opened now, inside the tap, so browsers allow it. It is pointed at WhatsApp once the
    // server answers, and closed again if it does not. It is cut off from this page straight away.
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null;
      try {
        tab.document.body.textContent = "Opening WhatsApp...";
      } catch {
        // A blank tab is fine.
      }
    }
    startTransition(async () => {
      try {
        const result = await createInvoiceLinkAction(invoiceId, contactId);
        if (result && "url" in result) {
          // The address goes only to the new tab. With no tab (a pop-up blocker) or one that was closed
          // before the server answered, a plain link is shown instead.
          if (tab && !tab.closed) tab.location.href = result.url;
          else setFallbackUrl(result.url);
        } else {
          tab?.close();
          setError(
            result && "error" in result
              ? result.error
              : "The WhatsApp message could not be prepared. Refresh the page and try again.",
          );
        }
      } catch {
        tab?.close();
        setError("The WhatsApp message could not be prepared. Refresh the page and try again.");
      } finally {
        busy.current = false;
        setNonce(Date.now());
      }
    });
  }

  return (
    <form ref={formRef} onSubmit={send} className="space-y-3">
      {error ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200"
        >
          {error}
        </p>
      ) : null}
      {blockedReason ? <p className="text-sm text-charcoal/70">{blockedReason}</p> : null}
      <label className="block text-sm font-medium text-charcoal">
        Who to send to
        <select
          value={contactId}
          onChange={(e) => {
            setContactId(e.target.value);
            setFallbackUrl(null);
          }}
          className={inputClass}
        >
          {contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}: {STATUS_TEXT[c.status]}
            </option>
          ))}
        </select>
      </label>
      {chosen ? (
        <p
          className={`text-sm ${chosen.status === "ok" ? "text-forest" : "text-charcoal/70"}`}
          aria-live="polite"
        >
          {STATUS_TEXT[chosen.status]}
        </p>
      ) : null}
      <button type="submit" disabled={pending || !ready} className={`${buttonClass} sm:w-auto`}>
        {pending ? "Preparing..." : "Send on WhatsApp"}
      </button>
      <p className="text-xs text-charcoal/60">
        This opens WhatsApp in a new tab with the message and a private link ready. You press send
        there yourself. Each press makes a new link. Links sent before keep working (up to 10 at
        once).
      </p>
      {fallbackUrl ? (
        <p className="text-sm">
          The new tab did not open or was closed.{" "}
          <a
            href={fallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-10 items-center font-semibold text-forest underline"
          >
            Open WhatsApp now<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      ) : null}
    </form>
  );
}
