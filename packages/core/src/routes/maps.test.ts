import { describe, expect, it, vi } from "vitest";
import { haversineMeters } from "./geo";
import {
  fakeMapsProvider,
  getMapsProvider,
  googleMapsProvider,
  MAPS_MESSAGES,
  MapsError,
} from "./maps";

const KEY = "secret-test-key";
const json = (body: unknown, ok = true) => ({ ok, json: async () => body }) as unknown as Response;

function fakeFetch(response: Response | Error) {
  return vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe("the fake map service", () => {
  it("gives the same made-up position for the same address, and none for 'not found'", async () => {
    const maps = fakeMapsProvider();
    const a = await maps.geocode("12 Made Up Street, Testville");
    const b = await maps.geocode("  12 MADE UP STREET, testville ");
    expect(a).not.toBeNull();
    expect(b).toEqual(a);
    expect(await maps.geocode("1 ZZ E2E Not Found Road")).toBeNull();
    expect(a!.lat).toBeGreaterThan(-26.5);
    expect(a!.lat).toBeLessThan(-26.0);
  });

  it("makes drive times slower than the straight line and walks slower than drives", async () => {
    const maps = fakeMapsProvider();
    const o = { lat: -26.2, lng: 28.0 };
    const d = { lat: -26.2, lng: 28.02 };
    const [drive] = await maps.matrix([o], [d], "DRIVE");
    const [walk] = await maps.matrix([o], [d], "WALK");
    const straight = haversineMeters(o, d);
    expect(drive!.meters).toBeGreaterThan(straight);
    expect(walk!.seconds).toBeGreaterThan(drive!.seconds);
    expect([drive!.from, drive!.to]).toEqual([0, 0]);
    const same = await maps.matrix([o], [o], "DRIVE");
    expect(same[0]).toMatchObject({ seconds: 0, meters: 0 });
  });
});

describe("the Google map service", () => {
  it("looks up an address in South Africa and reads the position", async () => {
    const fetchImpl = fakeFetch(
      json({
        status: "OK",
        results: [{ geometry: { location: { lat: -26.2, lng: 28.1 }, location_type: "ROOFTOP" } }],
      }),
    );
    const found = await googleMapsProvider(KEY, fetchImpl).geocode("12 Made Up Street, Testville");
    expect(found).toEqual({ lat: -26.2, lng: 28.1 });
    const url = new URL(String(fetchImpl.mock.calls[0]![0]));
    expect(url.hostname).toBe("maps.googleapis.com");
    expect(url.searchParams.get("address")).toBe("12 Made Up Street, Testville");
    expect(url.searchParams.get("components")).toBe("country:ZA");
    expect(url.searchParams.get("key")).toBe(KEY);
  });

  it("says not found for no result, a partial match or only an approximate place", async () => {
    const maps = (body: unknown) => googleMapsProvider(KEY, fakeFetch(json(body)));
    expect(await maps({ status: "ZERO_RESULTS", results: [] }).geocode("x")).toBeNull();
    expect(
      await maps({
        status: "OK",
        results: [{ partial_match: true, geometry: { location: { lat: 1, lng: 2 } } }],
      }).geocode("x"),
    ).toBeNull();
    expect(
      await maps({
        status: "OK",
        results: [{ geometry: { location: { lat: 1, lng: 2 }, location_type: "APPROXIMATE" } }],
      }).geocode("x"),
    ).toBeNull();
  });

  it("fails with a plain message that never contains the key", async () => {
    const cases: Response[] = [
      json({ status: "REQUEST_DENIED", results: [] }),
      json({}, false),
      json({ status: "OK", results: [] }),
    ];
    for (const response of cases) {
      const error = await googleMapsProvider(KEY, fakeFetch(response))
        .geocode("x")
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MapsError);
      expect((error as MapsError).code).toBe("FAILED");
      expect((error as MapsError).message).toBe(MAPS_MESSAGES.failed);
      expect(String(error)).not.toContain(KEY);
    }
    const down = await googleMapsProvider(KEY, fakeFetch(new Error(`boom ${KEY}`)))
      .geocode("x")
      .catch((e: unknown) => e);
    expect(down).toBeInstanceOf(MapsError);
    expect(String(down)).not.toContain(KEY);
  });

  it("asks for drive times without live traffic and reads the answers, with index 0 left out", async () => {
    const fetchImpl = fakeFetch(
      json([
        { destinationIndex: 0, duration: "600s", distanceMeters: 5200, condition: "ROUTE_EXISTS" },
        { originIndex: 0, destinationIndex: 1, duration: "90.4s", condition: "ROUTE_EXISTS" },
        { originIndex: 1, destinationIndex: 0, condition: "ROUTE_NOT_FOUND" },
      ]),
    );
    const maps = googleMapsProvider(KEY, fetchImpl);
    const cells = await maps.matrix(
      [
        { lat: -26.2, lng: 28.0 },
        { lat: -26.3, lng: 28.1 },
      ],
      [
        { lat: -26.25, lng: 28.05 },
        { lat: -26.26, lng: 28.06 },
      ],
      "DRIVE",
    );
    expect(cells).toEqual([
      { from: 0, to: 0, seconds: 600, meters: 5200 },
      { from: 0, to: 1, seconds: 90, meters: 0 },
    ]);
    const [url, init] = fetchImpl.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix");
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe(KEY);
    expect(headers["X-Goog-FieldMask"]).toBe(
      "originIndex,destinationIndex,duration,distanceMeters,condition",
    );
    const body = JSON.parse(String(init.body));
    expect(body.travelMode).toBe("DRIVE");
    expect(body.routingPreference).toBe("TRAFFIC_UNAWARE");
    expect(body.origins).toHaveLength(2);
    expect(body.origins[0]).toEqual({
      waypoint: { location: { latLng: { latitude: -26.2, longitude: 28.0 } } },
    });
  });

  it("asks for walks without a routing preference", async () => {
    const fetchImpl = fakeFetch(json([]));
    await googleMapsProvider(KEY, fetchImpl).matrix(
      [{ lat: -26.2, lng: 28.0 }],
      [{ lat: -26.21, lng: 28.0 }],
      "WALK",
    );
    const body = JSON.parse(String((fetchImpl.mock.calls[0]![1] as RequestInit).body));
    expect(body.travelMode).toBe("WALK");
    expect(body.routingPreference).toBeUndefined();
  });

  it("refuses a request with more than 25 places a side, and fails on a bad answer", async () => {
    const many = Array.from({ length: 26 }, () => ({ lat: -26.2, lng: 28.0 }));
    const maps = googleMapsProvider(KEY, fakeFetch(json([])));
    await expect(maps.matrix(many, [many[0]!], "DRIVE")).rejects.toThrow(/at most 25/);
    const bad = googleMapsProvider(KEY, fakeFetch(json({ nope: true })));
    await expect(bad.matrix([many[0]!], [many[1]!], "DRIVE")).rejects.toBeInstanceOf(MapsError);
  });
});

describe("getMapsProvider", () => {
  it("uses the fake only when asked and not in production", async () => {
    const env = { NODE_ENV: "development", MAPS_PROVIDER: "fake" } as unknown as NodeJS.ProcessEnv;
    expect(await getMapsProvider(env).geocode("12 Made Up Street")).not.toBeNull();
    const prod = { NODE_ENV: "production", MAPS_PROVIDER: "fake" } as unknown as NodeJS.ProcessEnv;
    expect(() => getMapsProvider(prod)).toThrow(MAPS_MESSAGES.notConfigured);
  });

  it("needs the key otherwise, and says so without naming any value", () => {
    const none = { NODE_ENV: "development" } as unknown as NodeJS.ProcessEnv;
    try {
      getMapsProvider(none);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(MapsError);
      expect((error as MapsError).code).toBe("NOT_CONFIGURED");
    }
    const keyed = {
      NODE_ENV: "production",
      GOOGLE_MAPS_API_KEY: KEY,
    } as unknown as NodeJS.ProcessEnv;
    expect(typeof getMapsProvider(keyed).geocode).toBe("function");
  });
});
