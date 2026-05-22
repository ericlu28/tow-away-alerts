import { logError, logWarn } from "./logger";

const MAPBOX_GEOCODE_URL = "https://api.mapbox.com/geocoding/v5/mapbox.places";

// Bounding box that covers San Francisco proper (minLng,minLat,maxLng,maxLat)
const SF_BBOX = "-122.5155,37.7034,-122.3573,37.8324";

// SF city center for proximity bias — prefers results closer to downtown
const SF_PROXIMITY = "-122.4194,37.7749";

// Mapbox relevance scores range 0–1. Below this threshold the top result is
// too uncertain to trust — return null rather than geocode to the wrong block.
const MIN_RELEVANCE = 0.5;

export interface GeocodeResult {
  lat: number;
  lng: number;
  normalizedAddress: string;
}

interface MapboxFeature {
  place_name: string;
  center: [number, number]; // [lng, lat]
  relevance: number; // 0–1, higher is more confident
}

interface MapboxResponse {
  features: MapboxFeature[];
}

/**
 * Geocodes a street address using the Mapbox Geocoding API.
 * Results are biased to San Francisco via bbox + proximity.
 * Returns null on network error, non-OK response, no results, or low confidence.
 */
export async function geocodeAddress(
  address: string,
  token: string
): Promise<GeocodeResult | null> {
  // bbox and proximity use commas that must not be percent-encoded, so append
  // them as literal strings after the URLSearchParams-encoded query.
  const params = new URLSearchParams({
    access_token: token,
    limit: "1",
    types: "address",
    country: "US",
  });
  const url =
    `${MAPBOX_GEOCODE_URL}/${encodeURIComponent(address)}.json` +
    `?${params.toString()}&bbox=${SF_BBOX}&proximity=${SF_PROXIMITY}`;

  let response: Response;
  try {
    response = await fetch(url);
  } catch (err) {
    logError("Mapbox geocode network error", { address, error: String(err) });
    return null;
  }

  if (!response.ok) {
    logError("Mapbox geocode request failed", {
      address,
      status: response.status,
      statusText: response.statusText,
    });
    return null;
  }

  let body: MapboxResponse;
  try {
    body = (await response.json()) as MapboxResponse;
  } catch {
    logError("Mapbox geocode non-JSON response", { address, status: response.status });
    return null;
  }

  if (!body.features || body.features.length === 0) {
    return null;
  }

  const feature = body.features[0];

  if (feature.relevance < MIN_RELEVANCE) {
    logWarn("Mapbox geocode low confidence result", {
      address,
      relevance: feature.relevance,
      place_name: feature.place_name,
    });
    return null;
  }

  return {
    lat: feature.center[1],
    lng: feature.center[0],
    normalizedAddress: feature.place_name,
  };
}
