// Earth's mean radius in meters (WGS-84 approximation)
const EARTH_RADIUS_M = 6_371_000;

/**
 * Returns the great-circle distance in meters between two lat/lng points
 * using the Haversine formula. Accurate to within ~0.5% for distances
 * relevant to intra-city matching (< 10 km).
 */
export function haversineDistance(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;

  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const Δφ = toRad(lat2 - lat1);
  const Δλ = toRad(lng2 - lng1);

  const a =
    Math.sin(Δφ / 2) ** 2 +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;

  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
