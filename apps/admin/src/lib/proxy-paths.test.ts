import { describe, expect, it } from "vitest";
import { isSelfCheckedPath } from "./proxy-paths";

const VISIT = "0b6f3a52-4c1e-4f7a-9a51-2f1d3c4b5a69";

describe("isSelfCheckedPath", () => {
  it.each([
    "/day",
    "/day/handover",
    `/day/${VISIT}`,
    `/api/day/visits/${VISIT}/photos`,
    `/api/day/photos/${VISIT}`,
    `/api/report-media/${VISIT}`,
  ])("lets %s through", (path) => {
    expect(isSelfCheckedPath(path)).toBe(true);
  });

  it.each([
    "/",
    "",
    "day",
    "/login",
    "/customers",
    "/jobs",
    "/dayx",
    "/days",
    "/day-old",
    "/Day",
    "/DAY",
    "/day/",
    "/day//handover",
    "/day/../customers",
    "/day/./handover",
    "/day/..",
    "/day/%2e%2e/customers",
    "/day%2F..%2Fcustomers",
    "/day%2fhandover",
    "/day/%2E%2E%2Fcustomers",
    "/day\\..\\customers",
    "/day/handover?x=1",
    "/day/handover#x",
    "/day/hand over",
    "/api",
    "/api/day",
    "/api/dayz",
    "/api/dayz/visits",
    "/api/day-x/visits",
    "/api/report-media",
    "/api/report-mediax/1",
    "/api/health",
    "/api/customers/1",
    "/api/day/../customers",
    "/api/day/%2e%2e/x",
    "/x/day",
    "/x/api/day/visits",
    "//day",
    `/day/${"a".repeat(300)}`,
  ])("does not let %s through", (path) => {
    expect(isSelfCheckedPath(path)).toBe(false);
  });
});
