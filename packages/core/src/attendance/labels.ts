export const PIN_PATTERN = /^\d{4,6}$/;
export const PIN_RULE = "A PIN is 4 to 6 digits.";

export const DAY_PARTS = ["FULL", "HALF"] as const;
export type DayPartValue = (typeof DAY_PARTS)[number];

/** Sentences the app compares against (to choose a fixed notice code) as well as shows. */
export const ATTENDANCE_MESSAGES = {
  workerNotFound: "That worker could not be found.",
  teamNotFound: "That team could not be found.",
  wrongPin: "That PIN is not right.",
  pinLocked: "Too many wrong tries. Try again in a few minutes.",
  noPin: "This worker has no PIN yet. Ask the owner to set one.",
  alreadyIn: "That worker is already checked in today.",
  photoNotSaved: "The selfie could not be saved. Try again.",
  notCheckedIn: "That worker is not checked in.",
  alreadyOut: "That worker is already checked out.",
  dayNotFound: "That day could not be found.",
  notToday: "Only today can be signed out here. Use a correction for an earlier day.",
  badTime: "That time is not allowed. It must be after check in, today, and not in the future.",
  placeNeeded: "Say where the worker left.",
  reasonNeeded: "Give a reason.",
  noteNeeded: "Write a note saying why.",
  nothingToChange: "Change something first.",
  dayExists: "That worker already has a record for that day.",
  badDate: "That date is not allowed.",
  jobTitleRule: "A job title is 1 to 60 characters.",
  pinRule: PIN_RULE,
  badLocation: "That location is not valid.",
  periodLocked:
    "That day is on a pay sheet that has been approved. The owner must reopen the sheet first.",
} as const;

export type AttendanceMessageKey = keyof typeof ATTENDANCE_MESSAGES;

export const ATTENDANCE_FLAGS = [
  "NO_CHECK_OUT",
  "NO_LOCATION",
  "ADDED_BY_STAFF",
  "EARLY_SIGN_OUT",
] as const;
export type AttendanceFlag = (typeof ATTENDANCE_FLAGS)[number];

export const ATTENDANCE_FLAG_WORDS: Record<AttendanceFlag, string> = {
  NO_CHECK_OUT: "No check out",
  NO_LOCATION: "No location",
  ADDED_BY_STAFF: "Added by staff",
  EARLY_SIGN_OUT: "Early sign out",
};
