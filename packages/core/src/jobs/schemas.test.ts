import { describe, expect, it } from "vitest";
import { SPECIAL_CHARACTERS } from "../invoices/schemas";
import {
  completionInputFromForm,
  completionSchema,
  correctionInputFromForm,
  correctionSchema,
  extraVisitInputFromForm,
  extraVisitSchema,
  itemUpdateInputFromForm,
  itemUpdateSchema,
  memberInputFromForm,
  memberSchema,
  notDoneInputFromForm,
  notDoneSchema,
  roundInputFromForm,
  roundSchema,
  teamInputFromForm,
  teamSchema,
  unitLabelInputFromForm,
  unitLabelSchema,
  unitNoteInputFromForm,
  unitNoteSchema,
  visitMoveInputFromForm,
  visitMoveSchema,
} from "./schemas";
import { SIGNATURE_MESSAGES } from "./signature";

const TODAY = "2026-12-04";
const ID = "3f2b8c1a-9d4e-4f6a-8b2c-1e5d7a9c0b34";
const OTHER_ID = "7a1c4e2b-5f8d-4b3a-9c6e-2d4f8a0b1c57";
const REFRESH = "Refresh the page and try again.";
const EM_DASH = String.fromCharCode(0x2014);
const NUL = String.fromCharCode(0);

type Parsed = { ok: boolean; input?: unknown; fieldErrors?: Record<string, string> };

function input<T extends Parsed>(result: T): Extract<T, { ok: true }>["input"] {
  expect(result.fieldErrors).toBeUndefined();
  expect(result.ok).toBe(true);
  return result.input as Extract<T, { ok: true }>["input"];
}

function errors(result: Parsed): Record<string, string> {
  expect(result.ok).toBe(false);
  const fieldErrors = result.fieldErrors ?? {};
  for (const message of Object.values(fieldErrors)) expect(message).not.toContain(EM_DASH);
  return fieldErrors;
}

describe("team form", () => {
  it("trims the name", () => {
    expect(input(teamInputFromForm({ name: "  ZZ E2E Team  " }))).toEqual({ name: "ZZ E2E Team" });
  });
  it("needs a name of 1 to 80 characters", () => {
    expect(errors(teamInputFromForm({})).name).toBe("Enter a team name.");
    expect(errors(teamInputFromForm({ name: "   " })).name).toBe("Enter a team name.");
    expect(input(teamInputFromForm({ name: "a".repeat(80) })).name).toHaveLength(80);
    expect(errors(teamInputFromForm({ name: "a".repeat(81) })).name).toBe(
      "Keep this under 80 characters.",
    );
  });
  it("refuses control characters, line breaks included", () => {
    for (const bad of [`ZZ${NUL}Team`, "ZZ\nTeam", "ZZ\tTeam"]) {
      expect(errors(teamInputFromForm({ name: bad })).name).toBe(SPECIAL_CHARACTERS);
    }
  });
  it("accepts its own output again", () => {
    const first = teamSchema.parse({ name: " ZZ E2E Team " });
    expect(teamSchema.parse(first)).toEqual(first);
  });
});

describe("member form", () => {
  it("works with and without a staff account", () => {
    expect(input(memberInputFromForm({ name: "ZZ E2E Sam", staffUserId: "" }))).toEqual({
      name: "ZZ E2E Sam",
      staffUserId: null,
    });
    expect(input(memberInputFromForm({ name: "ZZ E2E Sam" })).staffUserId).toBeNull();
    expect(input(memberInputFromForm({ name: "ZZ E2E Sam", staffUserId: ID })).staffUserId).toBe(
      ID,
    );
  });
  it("needs a name and a real staff id", () => {
    const found = errors(memberInputFromForm({ name: "", staffUserId: "somebody" }));
    expect(found.name).toBe("Enter a name.");
    expect(found.staffUserId).toBe("Choose a staff account from the list.");
    expect(errors(memberInputFromForm({ name: "a".repeat(81) })).name).toBe(
      "Keep this under 80 characters.",
    );
    expect(errors(memberInputFromForm({ name: `a${NUL}` })).name).toBe(SPECIAL_CHARACTERS);
  });
  it("accepts its own output again", () => {
    const first = memberSchema.parse({ name: "ZZ E2E Sam", staffUserId: null });
    expect(memberSchema.parse(first)).toEqual(first);
  });
});

describe("unit label", () => {
  it("is 1 to 20 characters of plain text", () => {
    expect(input(unitLabelInputFromForm({ label: " 12B " }))).toEqual({ label: "12B" });
    expect(unitLabelSchema.parse("a".repeat(20))).toHaveLength(20);
    expect(errors(unitLabelInputFromForm({ label: "a".repeat(21) })).label).toBe(
      "Keep this under 20 characters.",
    );
    expect(errors(unitLabelInputFromForm({ label: " " })).label).toBe("Enter a unit number.");
    expect(errors(unitLabelInputFromForm({ label: "1\n2" })).label).toBe(SPECIAL_CHARACTERS);
  });
});

const roundValues = {
  name: "ZZ E2E Weekly maintenance",
  teamId: ID,
  frequency: "WEEKLY",
  startDate: "2026-12-08",
  dayPosition: "2",
  items: "Mow the lawn\r\n\r\n  Trim the edges  \nBlow the paths\n",
};

describe("round form", () => {
  const parse = (changes: Record<string, string> = {}) =>
    roundInputFromForm({ ...roundValues, ...changes }, TODAY);

  it("reads one line of work per line, dropping blank lines", () => {
    expect(input(parse())).toEqual({
      name: "ZZ E2E Weekly maintenance",
      teamId: ID,
      frequency: "WEEKLY",
      startDate: "2026-12-08",
      dayPosition: 2,
      allTeams: false,
      bakkieStays: false,
      items: ["Mow the lawn", "Trim the edges", "Blow the paths"],
    });
  });
  it("is off for the two ticks when the boxes are not sent", () => {
    const parsed = input(parse());
    expect(parsed.allTeams).toBe(false);
    expect(parsed.bakkieStays).toBe(false);
  });
  it("is on for a tick that says on, each on its own", () => {
    const both = input(parse({ allTeams: "on", bakkieStays: "on" }));
    expect(both.allTeams).toBe(true);
    expect(both.bakkieStays).toBe(true);
    const one = input(parse({ bakkieStays: "on" }));
    expect(one.allTeams).toBe(false);
    expect(one.bakkieStays).toBe(true);
  });
  it("needs a name of 1 to 80 characters", () => {
    expect(errors(parse({ name: " " })).name).toBe("Enter a name for the round.");
    expect(input(parse({ name: "a".repeat(80) })).name).toHaveLength(80);
    expect(errors(parse({ name: "a".repeat(81) })).name).toBe("Keep this under 80 characters.");
    expect(errors(parse({ name: "a\nb" })).name).toBe(SPECIAL_CHARACTERS);
  });
  it("needs a team and a known frequency", () => {
    const found = errors(parse({ teamId: "", frequency: "DAILY" }));
    expect(found.teamId).toBe("Choose a team.");
    expect(found.frequency).toBe("Choose how often.");
    for (const frequency of [
      "WEEKLY",
      "FORTNIGHTLY",
      "MONTHLY",
      "QUARTERLY",
      "HALF_YEARLY",
      "YEARLY",
    ]) {
      expect(input(parse({ frequency })).frequency).toBe(frequency);
    }
  });
  it("takes a start date up to 2 years either way", () => {
    for (const startDate of ["2024-12-04", "2026-12-04", "2028-12-04"]) {
      expect(input(parse({ startDate })).startDate).toBe(startDate);
    }
    for (const startDate of ["2024-12-03", "2028-12-05"]) {
      expect(errors(parse({ startDate })).startDate).toBe("Choose a date within 2 years of today.");
    }
    for (const startDate of ["", "2027-02-29", "08/12/2026"]) {
      expect(errors(parse({ startDate })).startDate).toBe("Choose a valid date.");
    }
  });
  it("keeps an old stored start date sent back unchanged, but refuses a changed old one", () => {
    const stored = "2020-03-02";
    expect(
      input(roundInputFromForm({ ...roundValues, startDate: stored }, TODAY, stored)).startDate,
    ).toBe(stored);
    expect(
      errors(roundInputFromForm({ ...roundValues, startDate: "2020-03-09" }, TODAY, stored))
        .startDate,
    ).toBe("Choose a date within 2 years of today.");
    // Without the stored date (a new round) the old date is refused.
    expect(errors(parse({ startDate: stored })).startDate).toBe(
      "Choose a date within 2 years of today.",
    );
    // The other boxes are still checked when the old date is kept.
    expect(
      errors(roundInputFromForm({ ...roundValues, startDate: stored, name: " " }, TODAY, stored))
        .name,
    ).toBe("Enter a name for the round.");
  });
  it("takes a position from 1 to 50", () => {
    expect(input(parse({ dayPosition: "1" })).dayPosition).toBe(1);
    expect(input(parse({ dayPosition: " 50 " })).dayPosition).toBe(50);
    for (const dayPosition of ["", "0", "51", "-1", "1.5", "1e1", "two"]) {
      expect(errors(parse({ dayPosition })).dayPosition).toBe("Enter a position from 1 to 50.");
    }
  });
  it("takes 1 to 30 lines of work, each 1 to 200 characters of plain text", () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `Job ${i + 1}`).join("\n");
    expect(input(parse({ items: lines(30) })).items).toHaveLength(30);
    expect(errors(parse({ items: lines(31) })).items).toBe("Keep the work to 30 lines or fewer.");
    expect(errors(parse({ items: " \n \r\n" })).items).toBe("Add at least one line of work.");
    expect(input(parse({ items: "a".repeat(200) })).items[0]).toHaveLength(200);
    expect(errors(parse({ items: `Mow\n${"a".repeat(201)}` })).items).toBe(
      "Keep each line of work to 200 characters or fewer.",
    );
    expect(errors(parse({ items: `Mow${NUL}lawn` })).items).toBe(SPECIAL_CHARACTERS);
  });
  it("accepts its own output again, and refuses a bad value passed straight in", () => {
    const schema = roundSchema(TODAY);
    const first = input(parse());
    expect(schema.parse(first)).toEqual(first);
    expect(schema.safeParse({ ...first, items: [] }).success).toBe(false);
    expect(schema.safeParse({ ...first, items: ["  "] }).success).toBe(false);
    expect(schema.safeParse({ ...first, dayPosition: 51 }).success).toBe(false);
  });
});

describe("extra visit form", () => {
  const values = { propertyId: ID, teamId: OTHER_ID, date: TODAY, items: "Remove the stump" };
  const parse = (changes: Record<string, string> = {}) =>
    extraVisitInputFromForm({ ...values, ...changes }, TODAY);

  it("reads a good form", () => {
    expect(input(parse())).toEqual({
      propertyId: ID,
      teamId: OTHER_ID,
      date: TODAY,
      items: ["Remove the stump"],
    });
  });
  it("takes a date from today to a year ahead", () => {
    expect(input(parse({ date: "2027-12-04" })).date).toBe("2027-12-04");
    expect(errors(parse({ date: "2026-12-03" })).date).toBe("Choose today or a later date.");
    expect(errors(parse({ date: "2027-12-05" })).date).toBe("Choose a date within the next year.");
    expect(errors(parse({ date: "" })).date).toBe("Choose a valid date.");
    expect(errors(parse({ date: "2027-02-30" })).date).toBe("Choose a valid date.");
  });
  it("needs a team and some work", () => {
    const found = errors(parse({ teamId: "", items: "" }));
    expect(found.teamId).toBe("Choose a team.");
    expect(found.items).toBe("Add at least one line of work.");
  });
  it("treats a damaged property id as a page to refresh", () => {
    expect(errors(parse({ propertyId: "x" }))).toEqual({ form: REFRESH });
  });
  it("accepts its own output again", () => {
    const first = input(parse());
    expect(extraVisitSchema(TODAY).parse(first)).toEqual(first);
  });
});

describe("move or reschedule form", () => {
  const parse = (changes: Record<string, string> = {}) =>
    visitMoveInputFromForm({ teamId: OTHER_ID, date: TODAY, ...changes }, TODAY);

  it("reads a good form", () => {
    expect(input(parse({ teamId: ` ${OTHER_ID} ` }))).toEqual({ teamId: OTHER_ID, date: TODAY });
  });
  it("takes a date from today to a year ahead, like an extra visit", () => {
    expect(input(parse({ date: "2027-12-04" })).date).toBe("2027-12-04");
    expect(errors(parse({ date: "2026-12-03" })).date).toBe("Choose today or a later date.");
    expect(errors(parse({ date: "2027-12-05" })).date).toBe("Choose a date within the next year.");
    expect(errors(parse({ date: "" })).date).toBe("Choose a valid date.");
  });
  it("needs a team", () => {
    expect(errors(parse({ teamId: "" })).teamId).toBe("Choose a team.");
  });
  it("accepts its own output again", () => {
    const first = input(parse());
    expect(visitMoveSchema(TODAY).parse(first)).toEqual(first);
  });
});

// Made-up pen strokes: enough points to count as a signature.
const STROKES = [
  [
    [10, 10],
    [20, 20],
    [30, 25],
    [40, 30],
  ],
  [
    [50, 40],
    [60, 45],
    [70, 50],
    [80, 55],
  ],
];
const SIGNED = JSON.stringify(STROKES);

describe("completion form", () => {
  const signed = {
    note: "",
    teamSignature: SIGNED,
    siteSigned: "yes",
    siteName: " ZZ E2E Owner ",
    siteSignature: SIGNED,
    siteReason: "",
  };
  const parse = (changes: Record<string, string> = {}) =>
    completionInputFromForm({ ...signed, ...changes });

  it("reads a signed job", () => {
    expect(input(parse())).toEqual({
      note: null,
      teamSignature: STROKES,
      site: { signed: true, name: "ZZ E2E Owner", strokes: STROKES },
    });
  });
  it("reads a job with a reason for no site signature, ignoring the signing boxes", () => {
    for (const siteReason of ["NOBODY", "DECLINED"]) {
      expect(
        input(parse({ siteSigned: "no", siteReason, siteName: "", siteSignature: "junk" })).site,
      ).toEqual({ signed: false, reason: siteReason });
    }
    expect(errors(parse({ siteSigned: "no" })).siteReason).toBe(
      "Say why there is no site signature.",
    );
    expect(errors(parse({ siteSigned: "no", siteReason: "BUSY" })).siteReason).toBe(
      "Say why there is no site signature.",
    );
  });
  it("needs a choice about the site signature", () => {
    for (const siteSigned of ["", "maybe"]) {
      expect(errors(parse({ siteSigned })).siteSigned).toBe(
        "Choose whether someone on site is signing.",
      );
    }
  });
  it("keeps line breaks in the note, up to 1000 characters", () => {
    expect(input(parse({ note: "  Gate stuck.\r\nTap left on.  " })).note).toBe(
      "Gate stuck.\nTap left on.",
    );
    // A browser posts a line break as two characters; it counts as one.
    expect(input(parse({ note: `${"a\r\n".repeat(499)}ab` })).note).toHaveLength(1000);
    expect(input(parse({ note: "a".repeat(1000) })).note).toHaveLength(1000);
    expect(errors(parse({ note: "a".repeat(1001) })).note).toBe("Keep this under 1000 characters.");
    expect(errors(parse({ note: `a${NUL}b` })).note).toBe(SPECIAL_CHARACTERS);
    expect(errors(parse({ note: "a\tb" })).note).toBe(SPECIAL_CHARACTERS);
  });
  it("needs the team signature", () => {
    expect(errors(parse({ teamSignature: "" })).teamSignature).toBe(SIGNATURE_MESSAGES.missing);
    expect(errors(parse({ teamSignature: "[]" })).teamSignature).toBe(SIGNATURE_MESSAGES.missing);
    expect(errors(parse({ teamSignature: "[[[1,1]]]" })).teamSignature).toBe(
      SIGNATURE_MESSAGES.tooShort,
    );
    for (const teamSignature of ["not json", "{}", "null", "[[[601,1]]]", "[".repeat(300_000)]) {
      expect(errors(parse({ teamSignature })).teamSignature).toBe(SIGNATURE_MESSAGES.unreadable);
    }
  });
  it("needs the site signer's name and signature", () => {
    const found = errors(parse({ siteName: " ", siteSignature: "" }));
    expect(found.siteName).toBe("Enter the name of the person who signed.");
    expect(found.siteSignature).toBe(SIGNATURE_MESSAGES.missing);
    expect(errors(parse({ siteSignature: "oops" })).siteSignature).toBe(
      SIGNATURE_MESSAGES.unreadable,
    );
    expect(errors(parse({ siteName: "a".repeat(81) })).siteName).toBe(
      "Keep this under 80 characters.",
    );
    expect(errors(parse({ siteName: "a\nb" })).siteName).toBe(SPECIAL_CHARACTERS);
  });
  it("accepts its own output again", () => {
    const unsigned: Record<string, string> = {
      siteSigned: "no",
      siteReason: "NOBODY",
      note: "Done",
    };
    for (const changes of [{}, unsigned]) {
      const first = input(parse(changes));
      expect(completionSchema.parse(first)).toEqual(first);
    }
  });
});

describe("not done form", () => {
  it("needs a reason", () => {
    expect(input(notDoneInputFromForm({ reason: "RAIN", note: " " }))).toEqual({
      reason: "RAIN",
      note: null,
    });
    expect(errors(notDoneInputFromForm({})).reason).toBe("Choose why the job was not done.");
    expect(errors(notDoneInputFromForm({ reason: "SNOW" })).reason).toBe(
      "Choose why the job was not done.",
    );
  });
  it("needs a note for Other", () => {
    expect(errors(notDoneInputFromForm({ reason: "OTHER", note: "  " })).note).toBe(
      "Say what happened.",
    );
    expect(input(notDoneInputFromForm({ reason: "OTHER", note: "Road closed" })).note).toBe(
      "Road closed",
    );
  });
  it("keeps the note to 200 characters of plain text", () => {
    expect(
      input(notDoneInputFromForm({ reason: "TRUCK", note: "a".repeat(200) })).note,
    ).toHaveLength(200);
    expect(errors(notDoneInputFromForm({ reason: "TRUCK", note: "a".repeat(201) })).note).toBe(
      "Keep this under 200 characters.",
    );
    expect(errors(notDoneInputFromForm({ reason: "TRUCK", note: NUL })).note).toBe(
      SPECIAL_CHARACTERS,
    );
  });
  it("accepts its own output again", () => {
    const first = notDoneSchema.parse({ reason: "LOCKED_GATE", note: null });
    expect(notDoneSchema.parse(first)).toEqual(first);
  });
});

describe("correction form", () => {
  it("is 1 to 1000 characters, line breaks allowed", () => {
    expect(input(correctionInputFromForm({ text: " Wrong time.\r\nIt was 10:00. " }))).toEqual({
      text: "Wrong time.\nIt was 10:00.",
    });
    expect(errors(correctionInputFromForm({})).text).toBe("Enter the correction.");
    expect(errors(correctionInputFromForm({ text: " \r\n " })).text).toBe("Enter the correction.");
    expect(correctionSchema.parse({ text: "a".repeat(1000) }).text).toHaveLength(1000);
    expect(errors(correctionInputFromForm({ text: "a".repeat(1001) })).text).toBe(
      "Keep this under 1000 characters.",
    );
    expect(errors(correctionInputFromForm({ text: `a${NUL}` })).text).toBe(SPECIAL_CHARACTERS);
  });
});

describe("work item update", () => {
  it("reads done, not done with a reason, and cleared", () => {
    expect(input(itemUpdateInputFromForm({ done: "yes", reason: "left over" }))).toEqual({
      done: true,
    });
    expect(input(itemUpdateInputFromForm({ done: "no", reason: " Too wet " }))).toEqual({
      done: false,
      reason: "Too wet",
    });
    expect(input(itemUpdateInputFromForm({ done: "" }))).toEqual({ done: null });
  });
  it("needs a reason of 1 to 200 characters of plain text when not done", () => {
    expect(errors(itemUpdateInputFromForm({ done: "no", reason: "  " })).reason).toBe(
      "Say why in a few words.",
    );
    expect(errors(itemUpdateInputFromForm({ done: "no", reason: "a".repeat(201) })).reason).toBe(
      "Keep this under 200 characters.",
    );
    expect(errors(itemUpdateInputFromForm({ done: "no", reason: "a\nb" })).reason).toBe(
      SPECIAL_CHARACTERS,
    );
  });
  it("treats a missing or unknown choice as a page to refresh", () => {
    expect(errors(itemUpdateInputFromForm({}))).toEqual({ form: REFRESH });
    expect(errors(itemUpdateInputFromForm({ done: "perhaps" }))).toEqual({ form: REFRESH });
  });
  it("checks a value passed straight in", () => {
    expect(itemUpdateSchema.parse({ done: null })).toEqual({ done: null });
    expect(itemUpdateSchema.safeParse({ done: false }).success).toBe(false);
    expect(itemUpdateSchema.safeParse({ done: false, reason: "" }).success).toBe(false);
    expect(itemUpdateSchema.safeParse({}).success).toBe(false);
  });
});

describe("unit note", () => {
  it("is a reason of 1 to 200 characters of plain text", () => {
    expect(input(unitNoteInputFromForm({ reason: " Dog in garden " }))).toEqual({
      reason: "Dog in garden",
    });
    expect(unitNoteSchema.safeParse({ reason: "" }).success).toBe(false);
    expect(errors(unitNoteInputFromForm({ reason: "a".repeat(201) })).reason).toBe(
      "Keep this under 200 characters.",
    );
    expect(errors(unitNoteInputFromForm({ reason: `a${NUL}` })).reason).toBe(SPECIAL_CHARACTERS);
  });
  it("reads an empty box as removing the note", () => {
    expect(input(unitNoteInputFromForm({ reason: "   " }))).toEqual({ reason: "" });
  });
  it("treats a form without the box as a page to refresh", () => {
    expect(errors(unitNoteInputFromForm({}))).toEqual({ form: REFRESH });
  });
});
