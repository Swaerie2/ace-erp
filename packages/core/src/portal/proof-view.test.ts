import { describe, expect, it } from "vitest";
import { groupPortalProof, proofDayLabel, toProofJob, type ProofPropertyRow } from "./proof-view";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const row = (over: Partial<ProofPropertyRow> = {}): ProofPropertyRow => ({
  id: "p1",
  label: "Main",
  archivedAt: null,
  customerId: "c1",
  customerName: "ZZ E2E Alpha",
  jobCount: 1,
  jobs: [{ id: "v1", date: d("2026-12-01"), items: [{ done: true }] }],
  ...over,
});

describe("toProofJob", () => {
  it("flags some work not done only when an item is false", () => {
    expect(
      toProofJob({ id: "v", date: d("2026-12-01"), items: [{ done: true }, { done: false }] }),
    ).toEqual({
      visitId: "v",
      date: "2026-12-01",
      someNotDone: true,
    });
    expect(
      toProofJob({ id: "v", date: d("2026-12-01"), items: [{ done: true }, { done: null }] })
        .someNotDone,
    ).toBe(false);
    expect(toProofJob({ id: "v", date: d("2026-12-01"), items: [] }).someNotDone).toBe(false);
  });
});

describe("groupPortalProof", () => {
  it("puts own customers first, then complexes, each by name", () => {
    const proof = groupPortalProof({
      ownCustomerIds: ["c-own-b", "c-own-a"],
      properties: [
        row({ id: "p1", customerId: "c-cx", customerName: "ZZ E2E Aardvark Complex" }),
        row({ id: "p2", customerId: "c-own-b", customerName: "ZZ E2E Zulu" }),
        row({ id: "p3", customerId: "c-own-a", customerName: "ZZ E2E Bravo" }),
      ],
      nextVisits: new Map(),
    });
    expect(proof.groups.map((g) => [g.customerName, g.managed])).toEqual([
      ["ZZ E2E Bravo", false],
      ["ZZ E2E Zulu", false],
      ["ZZ E2E Aardvark Complex", true],
    ]);
  });

  it("sorts properties by label in natural order", () => {
    const proof = groupPortalProof({
      ownCustomerIds: ["c1"],
      properties: [row({ id: "a", label: "Unit 10" }), row({ id: "b", label: "Unit 2" })],
      nextVisits: new Map(),
    });
    expect(proof.groups[0]?.properties.map((p) => p.label)).toEqual(["Unit 2", "Unit 10"]);
  });

  it("keeps a property with only a next visit and leaves out one with neither jobs nor a next visit", () => {
    const proof = groupPortalProof({
      ownCustomerIds: ["c1"],
      properties: [
        row({ id: "only-next", label: "A", jobCount: 0, jobs: [] }),
        row({ id: "nothing", label: "B", jobCount: 0, jobs: [] }),
      ],
      nextVisits: new Map([["only-next", "2026-12-15"]]),
    });
    expect(proof.groups[0]?.properties).toEqual([
      {
        propertyId: "only-next",
        label: "A",
        archived: false,
        nextVisit: "2026-12-15",
        jobs: [],
        jobCount: 0,
      },
    ]);
  });

  it("never gives an archived property a next visit, and leaves it out when it has no jobs", () => {
    const proof = groupPortalProof({
      ownCustomerIds: ["c1"],
      properties: [
        row({ id: "old", label: "A", archivedAt: d("2026-01-01") }),
        row({ id: "old-empty", label: "B", archivedAt: d("2026-01-01"), jobCount: 0, jobs: [] }),
      ],
      nextVisits: new Map([
        ["old", "2026-12-15"],
        ["old-empty", "2026-12-15"],
      ]),
    });
    expect(proof.groups[0]?.properties.map((p) => [p.propertyId, p.archived, p.nextVisit])).toEqual(
      [["old", true, null]],
    );
  });

  it("drops a customer group with nothing left to show", () => {
    const proof = groupPortalProof({
      ownCustomerIds: ["c1", "c2"],
      properties: [
        row({ id: "p1", customerId: "c1" }),
        row({ id: "p2", customerId: "c2", jobCount: 0, jobs: [] }),
      ],
      nextVisits: new Map(),
    });
    expect(proof.groups.map((g) => g.customerId)).toEqual(["c1"]);
  });
});

describe("proofDayLabel", () => {
  it("gives the weekday, day and month without a year", () => {
    expect(proofDayLabel("2026-12-15")).toBe("Tuesday 15 December");
    expect(proofDayLabel("2027-01-01")).toBe("Friday 1 January");
  });
});
