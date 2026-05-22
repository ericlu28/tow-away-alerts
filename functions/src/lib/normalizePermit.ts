import { RawPermit, PermitSnapshot } from "../types/permit";
import { encodeGeohash } from "./geohash";

// Days ahead to consider a permit "active" — permits starting within this window get matched
const ACTIVE_WINDOW_DAYS = 7;

// Hardcoded PST offset. Off by 1 hour during PDT, acceptable for MVP.
const PACIFIC_OFFSET = "-08:00";

/**
 * Returned by normalizePermit. firstSeenAt and lastSeenAt are managed by
 * pollPermits, not the normalizer, since they depend on whether the record
 * already exists in Firestore.
 */
export type NormalizedPermit = Omit<PermitSnapshot, "firstSeenAt" | "lastSeenAt">;

/**
 * Converts a DataSF date string ("MM/DD/YYYY") and time string ("H:MM" 24-hour)
 * into an ISO 8601 timestamp in Pacific time. Returns null if any part is missing.
 */
function parseDateTimeToISO(date: string, time: string): string | null {
  const [month, day, year] = date.split("/");
  const [hours, minutes] = time.split(":");
  if (!month || !day || !year || !hours || !minutes) return null;

  return (
    `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` +
    `T${hours.padStart(2, "0")}:${minutes.padStart(2, "0")}:00${PACIFIC_OFFSET}`
  );
}

/**
 * Parses the location_1 block-face description string (e.g. "48TH AVE: JUDAH ST to KIRKHAM ST (1400 - 1499)")
 * into `{ streetName, crossStreetFrom, crossStreetTo }`. If `:` is absent the entire string becomes
 * `streetName`; if ` to ` is absent only `crossStreetFrom` is populated and `crossStreetTo` is null.
 */
function parseLocation(location1: string | undefined): {
  streetName: string | null;
  crossStreetFrom: string | null;
  crossStreetTo: string | null;
} {
  if (!location1) {
    return { streetName: null, crossStreetFrom: null, crossStreetTo: null };
  }

  const colonIdx = location1.indexOf(":");
  if (colonIdx === -1) {
    return { streetName: location1.trim(), crossStreetFrom: null, crossStreetTo: null };
  }

  const streetName = location1.slice(0, colonIdx).trim();
  const rest = location1
    .slice(colonIdx + 1)
    .replace(/\s*--[^-]+--\s*$/, "") // remove trailing "-- SIDE --"
    .replace(/\s*\([\d\s-]+\)\s*$/, "") // remove trailing "(1400 - 1499)"
    .trim();

  const toIdx = rest.toLowerCase().indexOf(" to ");
  if (toIdx === -1) {
    return { streetName, crossStreetFrom: rest, crossStreetTo: null };
  }

  return {
    streetName,
    crossStreetFrom: rest.slice(0, toIdx).trim(),
    crossStreetTo: rest.slice(toIdx + 4).trim(),
  };
}

/**
 * Returns true if `endAt` is in the future AND `startAt` is within the next
 * ACTIVE_WINDOW_DAYS days. Returns false if either value is null (null endAt
 * means the permit has no known end; null startAt is treated as already started).
 */
function computeIsActive(startAt: string | null, endAt: string | null): boolean {
  if (!endAt) return false;
  const now = Date.now();
  const windowEnd = now + ACTIVE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const end = new Date(endAt).getTime();
  const start = startAt ? new Date(startAt).getTime() : 0;
  return end >= now && start <= windowEnd;
}

export function normalizePermit(raw: RawPermit): NormalizedPermit | null {
  if (!raw.signid) return null;

  // Use signid-cnn as sourceId — signid alone is not unique across block faces
  const sourceId = raw.cnn ? `${raw.signid}-${raw.cnn}` : raw.signid;

  const startAt =
    raw.startdate && raw.starttime
      ? parseDateTimeToISO(raw.startdate, raw.starttime)
      : null;
  const endAt =
    raw.enddate && raw.endtime
      ? parseDateTimeToISO(raw.enddate, raw.endtime)
      : null;

  // Top-level lat/lng are strings; location_2 values are numbers
  const latitude =
    raw.latitude !== undefined
      ? parseFloat(raw.latitude)
      : (raw.location_2?.latitude ?? null);
  const longitude =
    raw.longitude !== undefined
      ? parseFloat(raw.longitude)
      : (raw.location_2?.longitude ?? null);

  const geohash =
    latitude !== null && longitude !== null && !isNaN(latitude) && !isNaN(longitude)
      ? encodeGeohash(latitude, longitude)
      : null;

  const { streetName, crossStreetFrom, crossStreetTo } = parseLocation(raw.location_1);

  const isActive = computeIsActive(startAt, endAt);

  return {
    sourceId,
    sourceType: "sftu-nd43",
    rawStatus: raw.category ?? null,
    startAt,
    endAt,
    streetName,
    crossStreetFrom,
    crossStreetTo,
    sideOfStreet: raw.sideofstreet ?? null,
    fullText: raw.location_1 ?? null,
    latitude,
    longitude,
    geohash,
    isActive,
    matchingStatus: isActive ? "pending" : "skipped",
    rawPayload: raw,
  };
}
