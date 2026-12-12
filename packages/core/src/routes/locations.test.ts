import { describe, expect, it } from "vitest";
import { addressForLookup, displayAddress } from "./locations";

const parts = {
  addressLine1: "12 Made Up Street",
  addressLine2: null,
  suburb: "Testville",
  city: "Boksburg",
  postalCode: "1459",
};

describe("addresses for the map service", () => {
  it("joins the parts that are filled in", () => {
    expect(displayAddress(parts)).toBe("12 Made Up Street, Testville, Boksburg, 1459");
    expect(
      displayAddress({ ...parts, addressLine2: "Unit 4", suburb: " ", postalCode: null }),
    ).toBe("12 Made Up Street, Unit 4, Boksburg");
  });

  it("adds the country so the lookup stays in South Africa", () => {
    expect(addressForLookup(parts)).toBe(
      "12 Made Up Street, Testville, Boksburg, 1459, South Africa",
    );
  });
});
