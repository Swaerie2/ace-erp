// Made-up rows for the route tests, written inside the test's rolled-back transaction.

import type { Prisma } from "../generated/prisma/client";
import type { RouteSettingsInput } from "./schemas";

type Tx = Prisma.TransactionClient;

export const routeSettingsInput = (over: Partial<RouteSettingsInput> = {}): RouteSettingsInput => ({
  baseAddress: "1 Made Up Yard, Testville",
  dayStartMinute: 450,
  dayLengthMinutes: 480,
  defaultOnSiteMinutes: 60,
  walkLimitMeters: 1000,
  maxMoveSuggestions: 10,
  geocodeCapPerMonth: 500,
  pairCapPerMonth: 20000,
  ...over,
});

/** Leaves only these properties active, so other rows in the development database cannot change a result. */
export async function isolateProperties(tx: Tx, keep: readonly string[]): Promise<void> {
  await tx.property.updateMany({
    where: { id: { notIn: [...keep] }, archivedAt: null },
    data: { archivedAt: new Date() },
  });
}

/** Empties the route tables (inside the test's transaction only). */
export async function cleanRouteTables(tx: Tx): Promise<void> {
  await tx.walkOverride.deleteMany({});
  await tx.travelTime.deleteMany({});
  await tx.mapsUsage.deleteMany({});
  await tx.routeSettings.deleteMany({});
}

/** Gives a property a found position. */
export async function placeAt(
  tx: Tx,
  propertyId: string,
  lat: number,
  lng: number,
  locatedAt: Date = new Date("2099-06-01T08:00:00Z"),
): Promise<void> {
  await tx.property.update({
    where: { id: propertyId },
    data: { latitude: lat, longitude: lng, locationStatus: "FOUND", locatedAt },
    select: { id: true },
  });
}
