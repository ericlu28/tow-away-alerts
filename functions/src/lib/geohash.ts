/**
 * Encodes a lat/lng coordinate into a geohash string.
 *
 * Geohash converts a 2D location into a short string where nearby locations
 * share a common prefix. We use this to enable proximity queries in Firestore,
 * which has no native geospatial support.
 *
 * Strategy:
 *  1. Store a geohash on each watchRequest and permitSnapshot at write time.
 *  2. At match time, take the first 6 chars of a permit's geohash (~1.2km box)
 *     and query Firestore for watches whose geohash starts with that prefix.
 *  3. Filter the small candidate set by precise haversine distance.
 *
 * Precision guide:
 *  6 chars ≈ 1.2km  — used for the Firestore prefix query (cast a wide net)
 *  7 chars ≈ 150m   — stored on documents for the haversine filter step
 */
const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";
const BITS_PER_CHAR = 5;

// Precision used when storing geohashes on Firestore documents (~150m accuracy)
export const STORED_PRECISION = 7;

// Prefix length used for Firestore proximity queries (~1.2km bounding box)
export const QUERY_PREFIX_LENGTH = 6;

export function encodeGeohash(lat: number, lng: number, precision = STORED_PRECISION): string {
  let idx = 0;
  let bit = 0;
  let evenBit = true;
  let geohash = "";

  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;

  while (geohash.length < precision) {
    if (evenBit) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        idx = idx * 2 + 1;
        lngMin = mid;
      } else {
        idx = idx * 2;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        idx = idx * 2 + 1;
        latMin = mid;
      } else {
        idx = idx * 2;
        latMax = mid;
      }
    }
    evenBit = !evenBit;

    if (++bit === BITS_PER_CHAR) {
      geohash += BASE32[idx];
      bit = 0;
      idx = 0;
    }
  }

  return geohash;
}
