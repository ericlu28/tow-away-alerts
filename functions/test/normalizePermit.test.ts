import { normalizePermit } from "../src/lib/normalizePermit";
import { RawPermit } from "../src/types/permit";
import fixtures from "./fixtures/datasf-sample.json";

const [
  permit48thAve,       // standard permit, enddate 2031, active
  permit19thAveWest,   // same signid as next, different cnn, enddate 2106, active
  permit19thAveCrossover, // backslash in cross street, enddate 2106, active
  _permitIrvingSt,     // standard, enddate 2031, active
  permitSealRock,      // startdate year 2201, not active
  permitMissionSt,     // complex multi-backslash from-street, no datetimeposted
  permitLombardSt,     // startdate/enddate year 3016, not active
  permit20thSt,        // recent permit 2025-2026, active
  permitFolsomSt,      // midnight starttime 0:00, active
] = fixtures as RawPermit[];

describe("normalizePermit", () => {
  describe("sourceId", () => {
    it("uses signid-cnn as sourceId", () => {
      const result = normalizePermit(permit48thAve);
      expect(result?.sourceId).toBe("77998-2068000");
    });

    it("produces distinct sourceIds for same signid with different cnn", () => {
      const a = normalizePermit(permit19thAveWest);
      const b = normalizePermit(permit19thAveCrossover);
      expect(a?.sourceId).toBe("69657-910201");
      expect(b?.sourceId).toBe("69657-909201");
      expect(a?.sourceId).not.toBe(b?.sourceId);
    });

    it("returns null when signid is missing", () => {
      const result = normalizePermit({} as RawPermit);
      expect(result).toBeNull();
    });
  });

  describe("date parsing", () => {
    it("parses startdate and starttime into an ISO timestamp", () => {
      const result = normalizePermit(permit48thAve);
      expect(result?.startAt).toBe("2016-12-05T07:00:00-08:00");
    });

    it("parses enddate and endtime into an ISO timestamp", () => {
      const result = normalizePermit(permit48thAve);
      expect(result?.endAt).toBe("2031-11-05T18:00:00-08:00");
    });

    it("handles midnight starttime (0:00)", () => {
      const result = normalizePermit(permitFolsomSt);
      expect(result?.startAt).toContain("T00:00:00");
    });

    it("handles half-hour times (6:30)", () => {
      const result = normalizePermit(permitMissionSt);
      expect(result?.startAt).toContain("T06:30:00");
    });

    it("returns null startAt when startdate has a missing month (e.g. '/05/2025')", () => {
      const raw: RawPermit = {
        signid: "99999",
        cnn: "1111",
        startdate: "/05/2025",
        starttime: "7:00",
        enddate: "01/01/2026",
        endtime: "18:00",
      };
      const result = normalizePermit(raw);
      expect(result?.startAt).toBeNull();
    });

    it("returns null startAt when starttime is missing entirely", () => {
      const raw: RawPermit = {
        signid: "99999",
        cnn: "1111",
        startdate: "01/01/2025",
        enddate: "01/01/2026",
        endtime: "18:00",
      };
      const result = normalizePermit(raw);
      expect(result?.startAt).toBeNull();
    });
  });

  describe("coordinates", () => {
    it("parses latitude and longitude from string fields", () => {
      const result = normalizePermit(permit48thAve);
      expect(result?.latitude).toBeCloseTo(37.7597, 3);
      expect(result?.longitude).toBeCloseTo(-122.5083, 3);
    });

    it("falls back to location_2 when top-level lat/lng are absent", () => {
      const raw: RawPermit = {
        signid: "99999",
        cnn: "1111",
        startdate: "01/01/2025",
        enddate: "01/01/2026",
        starttime: "7:00",
        endtime: "18:00",
        location_2: { latitude: 37.77, longitude: -122.41 },
      };
      const result = normalizePermit(raw);
      expect(result?.latitude).toBe(37.77);
      expect(result?.longitude).toBe(-122.41);
    });

    it("sets geohash when coordinates are present", () => {
      const result = normalizePermit(permit48thAve);
      expect(result?.geohash).toHaveLength(7);
    });

    it("sets geohash to null when coordinates are absent", () => {
      const raw: RawPermit = { signid: "99999", cnn: "1111" };
      const result = normalizePermit(raw);
      expect(result?.geohash).toBeNull();
    });
  });

  describe("location parsing", () => {
    it("extracts streetName and cross streets from a standard location_1", () => {
      const result = normalizePermit(permit48thAve);
      expect(result?.streetName).toBe("48TH AVE");
      expect(result?.crossStreetFrom).toBe("JUDAH ST");
      expect(result?.crossStreetTo).toBe("KIRKHAM ST");
    });

    it("strips the side suffix (-- WEST --) from cross streets", () => {
      const result = normalizePermit(permit19thAveWest);
      expect(result?.crossStreetFrom).toBe("IRVING ST");
      expect(result?.crossStreetTo).toBe("JUDAH ST");
    });

    it("handles backslash-separated alternatives in the from-street", () => {
      const result = normalizePermit(permit19thAveCrossover);
      expect(result?.streetName).toBe("19TH AVE");
      expect(result?.crossStreetFrom).toBe("CROSSOVER DR \\ LINCOLN WAY");
      expect(result?.crossStreetTo).toBe("IRVING ST");
    });

    it("handles complex multi-segment from-street", () => {
      const result = normalizePermit(permitMissionSt);
      expect(result?.streetName).toBe("MISSION ST");
      expect(result?.crossStreetFrom).toBe("13TH ST \\ DUBOCE AVE \\ HWY 101 NORTHBOUND RAMP \\ OTIS ST");
      expect(result?.crossStreetTo).toBe("ERIE ST");
    });

    it("stores the full location_1 text as fullText", () => {
      const result = normalizePermit(permit48thAve);
      expect(result?.fullText).toBe("48TH AVE: JUDAH ST to KIRKHAM ST (1400 - 1499)");
    });

    it("sets location fields to null when location_1 is absent", () => {
      const raw: RawPermit = { signid: "99999", cnn: "1111" };
      const result = normalizePermit(raw);
      expect(result?.streetName).toBeNull();
      expect(result?.crossStreetFrom).toBeNull();
      expect(result?.crossStreetTo).toBeNull();
      expect(result?.fullText).toBeNull();
    });

    it("uses the whole string as streetName when location_1 has no ':' separator", () => {
      const raw: RawPermit = {
        signid: "99999",
        cnn: "1111",
        location_1: "MAIN ST",
      };
      const result = normalizePermit(raw);
      expect(result?.streetName).toBe("MAIN ST");
      expect(result?.crossStreetFrom).toBeNull();
      expect(result?.crossStreetTo).toBeNull();
    });

    it("sets crossStreetFrom to the remainder and crossStreetTo to null when location_1 has ':' but no ' to '", () => {
      const raw: RawPermit = {
        signid: "99999",
        cnn: "1111",
        location_1: "MAIN ST: OAK AVE",
      };
      const result = normalizePermit(raw);
      expect(result?.streetName).toBe("MAIN ST");
      expect(result?.crossStreetFrom).toBe("OAK AVE");
      expect(result?.crossStreetTo).toBeNull();
    });

    it("sets all location fields to null when location_1 is undefined", () => {
      const raw: RawPermit = { signid: "99999", cnn: "1111", location_1: undefined };
      const result = normalizePermit(raw);
      expect(result?.streetName).toBeNull();
      expect(result?.crossStreetFrom).toBeNull();
      expect(result?.crossStreetTo).toBeNull();
    });
  });

  describe("isActive", () => {
    it("marks a permit with a future end date as active", () => {
      const result = normalizePermit(permit20thSt);
      expect(result?.isActive).toBe(true);
    });

    it("marks a permit with a far-future start date as not active", () => {
      // startdate year 2201 — not within 7-day window
      const result = normalizePermit(permitSealRock);
      expect(result?.isActive).toBe(false);
    });

    it("marks a permit with a garbage year (3016) as not active", () => {
      const result = normalizePermit(permitLombardSt);
      expect(result?.isActive).toBe(false);
    });
  });

  describe("matchingStatus", () => {
    it("sets matchingStatus to pending for active permits", () => {
      const result = normalizePermit(permit20thSt);
      expect(result?.matchingStatus).toBe("pending");
    });

    it("sets matchingStatus to skipped for inactive permits", () => {
      const result = normalizePermit(permitSealRock);
      expect(result?.matchingStatus).toBe("skipped");
    });
  });

  describe("rawPayload", () => {
    it("stores the original raw record", () => {
      const result = normalizePermit(permit48thAve);
      expect(result?.rawPayload).toEqual(permit48thAve);
    });
  });
});
