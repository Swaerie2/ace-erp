import { describe, expect, it } from "vitest";
import {
  haversineMeters,
  isWalkable,
  needsWalkLookup,
  parseCoordinates,
  walkSecondsEstimate,
} from "./geo";

describe("haversineMeters", () => {
  it("is zero for the same place", () => {
    expect(haversineMeters({ lat: -26.2, lng: 28.1 }, { lat: -26.2, lng: 28.1 })).toBe(0);
  });

  it("measures a tenth of a degree of longitude at this latitude as about 9.99 km", () => {
    const d = haversineMeters({ lat: -26.2, lng: 28.0 }, { lat: -26.2, lng: 28.1 });
    expect(Math.abs(d - 9989)).toBeLessThan(60);
  });

  it("is the same in both directions", () => {
    const a = { lat: -26.1, lng: 28.05 };
    const b = { lat: -26.25, lng: 28.2 };
    expect(haversineMeters(a, b)).toBeCloseTo(haversineMeters(b, a), 6);
  });
});

describe("parseCoordinates", () => {
  it("reads a plain latitude and longitude", () => {
    expect(parseCoordinates("-26.2041, 28.0473")).toEqual({ lat: -26.2041, lng: 28.0473 });
    expect(parseCoordinates("  -26.2041 28.0473 ")).toEqual({ lat: -26.2041, lng: 28.0473 });
    expect(parseCoordinates("-26.2;28.0")).toEqual({ lat: -26.2, lng: 28.0 });
  });

  it("reads a full Google Maps link, preferring the place pin over the view centre", () => {
    expect(
      parseCoordinates(
        "https://www.google.com/maps/place/Made+Up/@-26.3,28.3,17z/data=!3d-26.2041!4d28.0473",
      ),
    ).toEqual({ lat: -26.2041, lng: 28.0473 });
    expect(parseCoordinates("https://www.google.com/maps/@-26.2041,28.0473,15z")).toEqual({
      lat: -26.2041,
      lng: 28.0473,
    });
    expect(parseCoordinates("https://www.google.com/maps?q=-26.2041,28.0473")).toEqual({
      lat: -26.2041,
      lng: 28.0473,
    });
    expect(parseCoordinates("https://maps.google.com/?ll=-26.2041%2C28.0473")).toEqual({
      lat: -26.2041,
      lng: 28.0473,
    });
  });

  it("refuses a short link, an empty box, text and numbers out of range", () => {
    for (const bad of [
      "https://maps.app.goo.gl/AbCdEf123",
      "https://goo.gl/maps/AbCdEf123",
      "",
      "   ",
      "12 Made Up Street",
      "-96.2, 28.0",
      "-26.2, 190.0",
      "-26,2041; 28,0473",
    ]) {
      expect(parseCoordinates(bad), bad).toBeNull();
    }
  });
});

describe("walking", () => {
  it("only looks up a walk for pairs that could be within the limit", () => {
    expect(needsWalkLookup(1400, 1000)).toBe(true);
    expect(needsWalkLookup(1500, 1000)).toBe(true);
    expect(needsWalkLookup(1501, 1000)).toBe(false);
    expect(needsWalkLookup(10, 0)).toBe(false);
  });

  it("decides by the walking distance unless staff overrode it", () => {
    expect(isWalkable({ walkMeters: 900, limitMeters: 1000, override: null })).toBe(true);
    expect(isWalkable({ walkMeters: 1000, limitMeters: 1000, override: null })).toBe(true);
    expect(isWalkable({ walkMeters: 1001, limitMeters: 1000, override: null })).toBe(false);
    expect(isWalkable({ walkMeters: null, limitMeters: 1000, override: null })).toBe(false);
    expect(isWalkable({ walkMeters: 900, limitMeters: 0, override: null })).toBe(false);
    expect(isWalkable({ walkMeters: 5000, limitMeters: 1000, override: true })).toBe(true);
    expect(isWalkable({ walkMeters: 100, limitMeters: 1000, override: false })).toBe(false);
    expect(isWalkable({ walkMeters: null, limitMeters: 1000, override: true })).toBe(true);
  });

  it("estimates a walk of 1 km along the streets at about 13 minutes", () => {
    expect(walkSecondsEstimate(1000)).toBe(Math.round((1000 * 1.2) / (5000 / 3600)));
  });
});
