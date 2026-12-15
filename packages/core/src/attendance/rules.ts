import type { AttendanceFlag } from "./labels";

export type FlagInput = {
  /** "YYYY-MM-DD". */
  date: string;
  source: "CHECKED_IN" | "ADDED_BY_STAFF";
  locationMissing: boolean;
  checkOutAt: Date | null;
  checkOutKind: "ALL" | "MANUAL" | null;
  checkOutLat: number | null;
};

/** The flags shown on a day. They are information: none of them stops a day being paid. */
export function attendanceFlags(row: FlagInput, today: string): AttendanceFlag[] {
  const flags: AttendanceFlag[] = [];
  const added = row.source === "ADDED_BY_STAFF";
  if (added) flags.push("ADDED_BY_STAFF");
  if (row.checkOutAt === null && row.date < today) flags.push("NO_CHECK_OUT");
  const outWithoutLocation = !added && row.checkOutAt !== null && row.checkOutLat === null;
  if ((!added && row.locationMissing) || outWithoutLocation) flags.push("NO_LOCATION");
  if (row.checkOutKind === "MANUAL") flags.push("EARLY_SIGN_OUT");
  return flags;
}

/** A plain map address for a recorded position, or null when the numbers cannot be one. Numbers only. */
export function mapLink(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return `https://www.google.com/maps?q=${lat},${lng}`;
}
