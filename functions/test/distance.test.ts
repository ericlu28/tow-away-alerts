import { haversineDistance } from "../src/lib/distance";

describe("haversineDistance", () => {
  it("returns 0 for identical coordinates", () => {
    expect(haversineDistance(37.7749, -122.4194, 37.7749, -122.4194)).toBe(0);
  });

  it("returns ~111km per degree of latitude", () => {
    // One degree of latitude ≈ 111,195 m
    const dist = haversineDistance(0, 0, 1, 0);
    expect(dist).toBeGreaterThan(111_000);
    expect(dist).toBeLessThan(112_000);
  });

  it("returns ~100m for two nearby SF points", () => {
    // ~100 m north of a Market St reference point
    const dist = haversineDistance(37.7749, -122.4194, 37.7758, -122.4194);
    expect(dist).toBeGreaterThan(90);
    expect(dist).toBeLessThan(110);
  });

  it("is symmetric — order of points does not matter", () => {
    const a = haversineDistance(37.7749, -122.4194, 37.7800, -122.4100);
    const b = haversineDistance(37.7800, -122.4100, 37.7749, -122.4194);
    expect(a).toBeCloseTo(b, 6);
  });

  it("handles coordinates across the antimeridian", () => {
    // Two points either side of the 180° meridian should give a small distance
    const dist = haversineDistance(0, 179.9999, 0, -179.9999);
    expect(dist).toBeLessThan(100);
  });
});
