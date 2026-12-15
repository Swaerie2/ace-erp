"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { buttonClass, inputClass } from "@/components/auth-card";
import { shrinkSelfie } from "./shrink";
import { withTimeout } from "./with-timeout";

type Position = { lat: number; lng: number; accuracy: number };

const SIGNED_OUT = "You are signed out. Refresh the page and sign in again.";
const FAILED = "Something went wrong. Try again.";
const PICTURE = "That photo could not be read. Take it again.";

const noSubscription = () => () => undefined;

/** The browser's own timeout only starts once the location prompt is answered, so the wait is capped here. */
const POSITION_WAIT_MS = 12_000;

/**
 * The phone's position, or null when it cannot be read (refused, unavailable, or no answer to the prompt
 * within 12 seconds). The check in never waits longer than that: it goes through flagged "No location".
 */
function readPosition(): Promise<Position | null> {
  return withTimeout(askForPosition(), POSITION_WAIT_MS, null);
}

function askForPosition(): Promise<Position | null> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  });
}

/**
 * The check in form for one worker: the worker's PIN, the team for today and a selfie. The photo is shrunk on
 * the phone and sent with the position (when readable) to /api/attendance/check-in. The PIN is only ever sent
 * in that request: it is not logged, not put in an address and cleared after any refusal.
 */
export function CheckInForm({
  memberId,
  workerName,
  teams,
  defaultTeamId,
}: {
  memberId: string;
  workerName: string;
  teams: { id: string; name: string }[];
  defaultTeamId: string;
}) {
  const router = useRouter();
  const [pin, setPin] = useState("");
  // The button stays off until this component is live, so a form sent before then cannot reach the browser's
  // own submit (which would not run the handler below).
  // False on the server and while hydrating, true once live in the browser.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  function fail(text: string) {
    setMessage(text);
    setPin("");
    setBusy(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const file = form.get("selfie");
    const teamId = form.get("teamId");
    if (!(file instanceof File) || file.size === 0 || pin === "") {
      setMessage(PICTURE);
      return;
    }
    setBusy(true);
    setMessage(null);

    const position = await readPosition();
    let blob: Blob;
    try {
      blob = await shrinkSelfie(file);
    } catch {
      return fail(PICTURE);
    }

    const body = new FormData();
    body.set("memberId", memberId);
    body.set("pin", pin);
    body.set("teamId", typeof teamId === "string" ? teamId : "");
    if (position) {
      body.set("lat", String(position.lat));
      body.set("lng", String(position.lng));
      body.set("accuracy", String(Math.round(position.accuracy)));
    }
    body.set("photo", new File([blob], "selfie.jpg", { type: "image/jpeg" }));

    let data: { ok?: boolean; message?: string; error?: string };
    try {
      // "manual": the proxy answers a signed-out request with a redirect to /login, and following it would
      // send the PIN and the selfie there again.
      const response = await fetch("/api/attendance/check-in", {
        method: "POST",
        body,
        redirect: "manual",
      });
      if (response.type === "opaqueredirect") return fail(SIGNED_OUT);
      try {
        data = (await response.json()) as typeof data;
      } catch {
        // Not JSON: the sign-in page or a gateway answered, so the staff sign-in has ended.
        return fail(SIGNED_OUT);
      }
    } catch {
      return fail(FAILED);
    }
    if (data.ok) {
      router.replace("/attendance?notice=checkedIn");
      router.refresh();
      return;
    }
    fail(data.message ?? data.error ?? FAILED);
  }

  return (
    <form
      method="post"
      onSubmit={submit}
      className="mt-4 space-y-4 border-t border-charcoal/10 pt-4"
    >
      <p className="text-sm text-charcoal/80">
        Hand the phone to {workerName}. They type their PIN and take a selfie.
      </p>
      <label className="block text-sm font-medium text-charcoal">
        PIN
        <input
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          required
          className={inputClass}
        />
      </label>
      <label className="block text-sm font-medium text-charcoal">
        Team today
        <select name="teamId" defaultValue={defaultTeamId} className={inputClass}>
          {teams.map((team) => (
            <option key={team.id} value={team.id}>
              {team.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm font-medium text-charcoal">
        Selfie
        <input
          name="selfie"
          type="file"
          accept="image/*"
          capture="user"
          required
          className={inputClass}
        />
      </label>
      {message ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200"
        >
          {message}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy || !hydrated}
        aria-disabled={busy || !hydrated}
        className={buttonClass}
      >
        {busy ? "Checking in..." : "Check in"}
      </button>
    </form>
  );
}
