import { encodeGeohash, STORED_PRECISION, QUERY_PREFIX_LENGTH } from "../src/lib/geohash";

describe("encodeGeohash", () => {
  it("returns a string of the requested precision", () => {
    const result = encodeGeohash(37.7749, -122.4194);
    expect(result).toHaveLength(STORED_PRECISION);
  });

  it("produces the correct geohash for a known SF location", () => {
    // 37.7749, -122.4194 is roughly City Hall, SF
    const result = encodeGeohash(37.7749, -122.4194);
    expect(result).toBe("9q8yyk8");
  });

  it("nearby locations share a query-prefix-length prefix", () => {
    const a = encodeGeohash(37.7749, -122.4194);
    const b = encodeGeohash(37.7750, -122.4195); // ~15m away
    expect(a.slice(0, QUERY_PREFIX_LENGTH)).toBe(b.slice(0, QUERY_PREFIX_LENGTH));
  });

  it("distant locations do not share a query-prefix-length prefix", () => {
    const sf = encodeGeohash(37.7749, -122.4194);
    const la = encodeGeohash(34.0522, -118.2437);
    expect(sf.slice(0, QUERY_PREFIX_LENGTH)).not.toBe(la.slice(0, QUERY_PREFIX_LENGTH));
  });
});
