"use server";

import {
  addDay,
  ATTENDANCE_MESSAGES,
  correctDay,
  DomainError,
  inTx,
  manualSignOut,
  MANAGEMENT,
  signOutAll,
  type Actor,
  type Location,
} from "@ace/core";
import { redirect } from "next/navigation";
import { toActor } from "@/lib/actor";
import { attendanceNoticeCode } from "@/lib/attendance-notice";
import { requireStaff } from "@/lib/auth";

// Every action here is for the owner and the manager. Each goes back to the page with a fixed notice code:
// the position, the place, the reason, the note and the names never travel in the address bar or a log.

const PAGE = "/attendance";
/** South Africa has no summer time, so its clock is always two hours ahead of UTC. */
const SA_OFFSET = "+02:00";
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type Tx = Parameters<Parameters<typeof inTx>[0]>[0];

const text = (formData: FormData, name: string): string => {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** The phone's position from the hidden fields, or null when it was not readable. */
function locationOf(formData: FormData): Location | null {
  const rawLat = text(formData, "lat");
  const rawLng = text(formData, "lng");
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (rawLat === "" || rawLng === "" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const rawAccuracy = text(formData, "accuracy");
  const accuracy = Number(rawAccuracy);
  return {
    lat,
    lng,
    accuracyMeters: rawAccuracy !== "" && Number.isFinite(accuracy) ? accuracy : null,
  };
}

/**
 * "HH:MM" on the given South African day as a Date. Null when the box was left empty; a time that cannot be
 * read is refused with the "time not allowed" sentence.
 */
function timeOn(day: string, hhmm: string): Date | null {
  if (hhmm === "") return null;
  const at =
    DAY_PATTERN.test(day) && /^\d{2}:\d{2}$/.test(hhmm)
      ? new Date(`${day}T${hhmm}:00${SA_OFFSET}`)
      : null;
  if (at === null || Number.isNaN(at.getTime())) throw new DomainError(ATTENDANCE_MESSAGES.badTime);
  return at;
}

/**
 * Runs one step in a transaction and goes back to the page with a fixed notice code: the success code (or the
 * one the step returns), or the code of the refusal. `redirect()` is called outside the try block.
 */
async function run(
  success: string,
  step: (actor: Actor, tx: Tx) => Promise<string | void>,
  page: string = PAGE,
): Promise<never> {
  const actor = await toActor(await requireStaff(MANAGEMENT));
  let code = success;
  try {
    const extra = await inTx((tx) => step(actor, tx));
    if (typeof extra === "string") code = extra;
  } catch (error) {
    code = attendanceNoticeCode(error);
  }
  redirect(`${page}${page.includes("?") ? "&" : "?"}notice=${code}`);
}

/** Signs out everyone checked in today, with the manager's phone location when it was readable. */
export async function signOutAllAction(formData: FormData): Promise<void> {
  const location = locationOf(formData);
  await run("signedOutAll", async (actor, tx) => {
    const { count } = await signOutAll(tx, actor, location);
    // Digits only: a count is all that travels in the address bar.
    return `signedOutAll&n=${Math.max(0, Math.min(Math.trunc(count), 999))}`;
  });
}

/** Signs one worker out early: the time (now when empty), the place and the reason. */
export async function signOutEarlyAction(formData: FormData): Promise<void> {
  await run("signedOutEarly", (actor, tx) =>
    manualSignOut(tx, actor, {
      attendanceId: text(formData, "attendanceId"),
      at: timeOn(text(formData, "day"), text(formData, "time")),
      place: text(formData, "place"),
      reason: text(formData, "reason"),
      location: locationOf(formData),
    }),
  );
}

/** Changes a day's full or half, or its check out time, with a note saying why. */
export async function correctDayAction(formData: FormData): Promise<void> {
  const part = text(formData, "dayPart");
  const from = text(formData, "from");
  const to = text(formData, "to");
  const page =
    text(formData, "back") === "days" && DAY_PATTERN.test(from) && DAY_PATTERN.test(to)
      ? `/attendance/days?from=${from}&to=${to}`
      : PAGE;
  await run(
    "corrected",
    (actor, tx) =>
      correctDay(tx, actor, {
        attendanceId: text(formData, "attendanceId"),
        dayPart: part === "FULL" || part === "HALF" ? part : null,
        checkOutAt: timeOn(text(formData, "day"), text(formData, "time")),
        note: text(formData, "note"),
      }),
    page,
  );
}

/** Adds a day a worker worked but was never checked in. */
export async function addDayAction(formData: FormData): Promise<void> {
  const part = text(formData, "dayPart");
  await run("dayAdded", async (actor, tx) => {
    await addDay(tx, actor, {
      memberId: text(formData, "memberId"),
      date: text(formData, "date"),
      teamId: text(formData, "teamId"),
      dayPart: part === "HALF" ? "HALF" : "FULL",
      note: text(formData, "note"),
    });
  });
}
