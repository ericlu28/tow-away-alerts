import { geocodeAddress, GeocodeResult } from "../src/lib/geocode";

const TOKEN = "test-token";
const SF_ADDRESS = "123 Market St, San Francisco, CA";

function makeMapboxResponse(
  features: Array<{ place_name: string; center: [number, number]; relevance?: number }>
) {
  const normalized = features.map((f) => ({ relevance: 0.9, ...f }));
  return {
    ok: true,
    json: () => Promise.resolve({ features: normalized }),
  };
}

describe("geocodeAddress", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("returns lat/lng/normalizedAddress for a valid address", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      makeMapboxResponse([
        {
          place_name:
            "123 Market Street, San Francisco, California 94103, United States",
          center: [-122.4194, 37.7749],
        },
      ]) as unknown as Response
    );

    const result = await geocodeAddress(SF_ADDRESS, TOKEN);

    expect(result).toEqual<GeocodeResult>({
      lat: 37.7749,
      lng: -122.4194,
      normalizedAddress:
        "123 Market Street, San Francisco, California 94103, United States",
    });
  });

  it("returns null when features array is empty", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      makeMapboxResponse([]) as unknown as Response
    );

    const result = await geocodeAddress(SF_ADDRESS, TOKEN);
    expect(result).toBeNull();
  });

  it("returns null on a non-OK HTTP response", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: "Unauthorized",
    } as Response);

    const result = await geocodeAddress(SF_ADDRESS, TOKEN);
    expect(result).toBeNull();
  });

  it("returns null on a network error", async () => {
    jest.spyOn(global, "fetch").mockRejectedValueOnce(
      new Error("Network failure")
    );

    const result = await geocodeAddress(SF_ADDRESS, TOKEN);
    expect(result).toBeNull();
  });

  it("URL-encodes the address in the request path", async () => {
    const fetchSpy = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        makeMapboxResponse([
          { place_name: "100 Van Ness Ave, SF", center: [-122.42, 37.776] },
        ]) as unknown as Response
      );

    await geocodeAddress("100 Van Ness Ave, SF", TOKEN);

    const calledUrl = fetchSpy.mock.calls[0][0] as string;
    expect(calledUrl).toContain(encodeURIComponent("100 Van Ness Ave, SF"));
  });

  it("returns null when relevance is below the minimum threshold", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      makeMapboxResponse([
        { place_name: "123 Market St, SF", center: [-122.4194, 37.7749], relevance: 0.3 },
      ]) as unknown as Response
    );

    const result = await geocodeAddress(SF_ADDRESS, TOKEN);
    expect(result).toBeNull();
  });

  it("accepts a result exactly at the minimum relevance threshold", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      makeMapboxResponse([
        { place_name: "123 Market St, SF", center: [-122.4194, 37.7749], relevance: 0.5 },
      ]) as unknown as Response
    );

    const result = await geocodeAddress(SF_ADDRESS, TOKEN);
    expect(result).not.toBeNull();
  });

  it("includes SF bbox and proximity in the request URL", async () => {
    const fetchSpy = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        makeMapboxResponse([
          { place_name: "123 Market St, SF", center: [-122.4194, 37.7749] },
        ]) as unknown as Response
      );

    await geocodeAddress(SF_ADDRESS, TOKEN);

    const calledUrl = fetchSpy.mock.calls[0][0] as string;
    expect(calledUrl).toContain("bbox=");
    expect(calledUrl).toContain("proximity=");
    expect(calledUrl).toContain("country=US");
  });
});
