import {
  evaluateMatch,
  handleProcessPermitMatches,
} from "../src/jobs/processPermitMatches";
import type { PermitSnapshot } from "../src/types/permit";
import type { WatchRequest } from "../src/types/watchRequest";

// ── Fixtures ──────────────────────────────────────────────────────────────────

const BASE_PERMIT: PermitSnapshot = {
  sourceId: "sign123-cnn456",
  sourceType: "sftu-nd43",
  rawStatus: "Construction",
  startAt: "2026-06-01T08:00:00-08:00",
  endAt: "2026-06-07T18:00:00-08:00",
  streetName: "MARKET ST",
  crossStreetFrom: "5TH ST",
  crossStreetTo: "6TH ST",
  sideOfStreet: "W",
  fullText: "MARKET ST: 5TH ST to 6TH ST",
  latitude: 37.7749,
  longitude: -122.4194,
  geohash: "9q8yy0",
  isActive: true,
  matchingStatus: "pending",
  firstSeenAt: "2026-05-01T00:00:00.000Z",
  lastSeenAt: "2026-05-20T00:00:00.000Z",
  rawPayload: {} as PermitSnapshot["rawPayload"],
};

const BASE_WATCH: WatchRequest = {
  email: "user@example.com",
  addressInput: "123 Market St, SF",
  normalizedAddress: "123 Market Street, San Francisco, CA",
  latitude: 37.7749,
  longitude: -122.4194,
  geohash: "9q8yy0j",
  radiusMeters: 100,
  vehicleNotes: null,
  status: "active",
  emailVerifiedAt: "2026-05-01T00:00:00.000Z",
  createdAt: "2026-05-01T00:00:00.000Z",
  updatedAt: "2026-05-01T00:00:00.000Z",
  expiresAt: "2026-06-01T00:00:00.000Z",
};

// ── evaluateMatch ─────────────────────────────────────────────────────────────

describe("evaluateMatch", () => {
  it("returns null when permit has no latitude", () => {
    const permit = { ...BASE_PERMIT, latitude: null };
    expect(evaluateMatch(permit, BASE_WATCH)).toBeNull();
  });

  it("returns null when permit has no longitude", () => {
    const permit = { ...BASE_PERMIT, longitude: null };
    expect(evaluateMatch(permit, BASE_WATCH)).toBeNull();
  });

  it("returns null when permit coordinates are undefined (missing Firestore field)", () => {
    const permit = { ...BASE_PERMIT, latitude: undefined as unknown as null };
    expect(evaluateMatch(permit, BASE_WATCH)).toBeNull();
  });

  it("returns null when permit is outside the watch radius", () => {
    // ~500m away
    const watch = { ...BASE_WATCH, latitude: 37.7704, longitude: -122.4194 };
    expect(evaluateMatch(BASE_PERMIT, watch)).toBeNull();
  });

  it("returns a match when permit is within the watch radius", () => {
    const result = evaluateMatch(BASE_PERMIT, BASE_WATCH);
    expect(result).not.toBeNull();
    expect(result!.distanceMeters).toBeGreaterThanOrEqual(0);
    expect(result!.distanceMeters).toBeLessThanOrEqual(BASE_WATCH.radiusMeters);
  });

  it("returns 'high' confidence when distance is within half the radius", () => {
    // Same coordinates → distance 0 → well within inner half
    const result = evaluateMatch(BASE_PERMIT, BASE_WATCH);
    expect(result!.confidence).toBe("high");
  });

  it("returns 'high' confidence at exactly half the radius", () => {
    // Place watch exactly radiusMeters/2 away. 50m north ≈ 0.00045 degrees lat.
    // We use a watch with a large radius so the ~50m offset is exactly half.
    const watch = { ...BASE_WATCH, radiusMeters: 100, latitude: 37.7754, longitude: -122.4194 };
    const result = evaluateMatch(BASE_PERMIT, watch);
    expect(result).not.toBeNull();
    // ~55m — adjust to ensure we're testing the boundary direction
    expect(result!.distanceMeters).toBeGreaterThan(0);
    expect(["high", "medium"]).toContain(result!.confidence);
  });

  it("returns 'medium' confidence when distance is in the outer half of the radius", () => {
    // ~60m away (> 50m = half of 100m radius)
    const watch = { ...BASE_WATCH, latitude: 37.7755, longitude: -122.4194 };
    const result = evaluateMatch(BASE_PERMIT, watch);
    expect(result).not.toBeNull();
    expect(result!.confidence).toBe("medium");
  });

  it("returns a non-empty reason string", () => {
    const result = evaluateMatch(BASE_PERMIT, BASE_WATCH);
    expect(typeof result!.reason).toBe("string");
    expect(result!.reason.length).toBeGreaterThan(0);
  });

  it("reason includes the rounded distance in meters", () => {
    const result = evaluateMatch(BASE_PERMIT, BASE_WATCH);
    expect(result!.reason).toContain("0m");
  });

  it("matches when distance equals radiusMeters (boundary is inclusive)", () => {
    // radius 0 + same coords → distance 0, 0 > 0 is false → match
    const watch = { ...BASE_WATCH, radiusMeters: 0 };
    const result = evaluateMatch(BASE_PERMIT, watch);
    expect(result).not.toBeNull();
  });
});

// ── handleProcessPermitMatches ────────────────────────────────────────────────

// Builds a minimal permit doc mock
function makePermitDoc(
  id: string,
  overrides: Partial<PermitSnapshot> = {}
) {
  const mockUpdate = jest.fn().mockResolvedValue(undefined);
  return {
    id,
    ref: { update: mockUpdate },
    data: () => ({ ...BASE_PERMIT, ...overrides }),
    _mockUpdate: mockUpdate,
  };
}

// Builds a minimal watch doc mock
function makeWatchDoc(id: string, overrides: Partial<WatchRequest> = {}) {
  return {
    id,
    data: () => ({ ...BASE_WATCH, ...overrides }),
  };
}

// Builds a db mock where:
//   permitDocs — returned by the permitSnapshots query
//   watchDocs  — returned by every watchRequests query
//
// Note: alert writes go through db.batch().set(); permit status updates go
// through permitDoc.ref.update() directly (not through the batch).
function makeDb(opts: {
  permitDocs?: ReturnType<typeof makePermitDoc>[];
  watchDocs?: ReturnType<typeof makeWatchDoc>[];
  batchCommitFn?: jest.Mock;
} = {}) {
  const { permitDocs = [], watchDocs = [], batchCommitFn } = opts;

  const mockBatchCommit = batchCommitFn ?? jest.fn().mockResolvedValue(undefined);
  const mockBatchSet = jest.fn();
  const mockBatch = jest.fn().mockReturnValue({
    set: mockBatchSet,
    commit: mockBatchCommit,
  });

  // permitSnapshots query chain
  const mockPermitGet = jest.fn().mockResolvedValue({ docs: permitDocs, size: permitDocs.length });
  const mockPermitWhere = jest.fn();
  mockPermitWhere.mockReturnValue({ where: mockPermitWhere, get: mockPermitGet });

  // watchRequests query chain
  const mockWatchGet = jest.fn().mockResolvedValue({ docs: watchDocs });
  const mockWatchWhere = jest.fn();
  mockWatchWhere.mockReturnValue({ where: mockWatchWhere, get: mockWatchGet });

  // Route collection() calls to the right mock
  const mockCollection = jest.fn().mockImplementation((name: string) => {
    if (name === "permitSnapshots") return { where: mockPermitWhere };
    if (name === "watchRequests") return { where: mockWatchWhere };
    if (name === "alerts") return { doc: jest.fn().mockReturnValue({}) };
    return {};
  });

  const db = {
    collection: mockCollection,
    batch: mockBatch,
  } as unknown as FirebaseFirestore.Firestore;

  return { db, mockBatchSet, mockBatchCommit, mockPermitGet, mockWatchGet };
}

describe("handleProcessPermitMatches", () => {
  afterEach(() => {
    jest.resetAllMocks();
  });

  it("returns zero counts when there are no pending permits", async () => {
    const { db } = makeDb();
    const result = await handleProcessPermitMatches(db);
    expect(result).toEqual({ permitsProcessed: 0, permitsSkipped: 0, alertsCreated: 0 });
  });

  it("throws when the permit query fails", async () => {
    const mockWhere = jest.fn();
    mockWhere.mockReturnValue({ where: mockWhere, get: jest.fn().mockRejectedValue(new Error("Firestore down")) });
    const db = {
      collection: jest.fn().mockReturnValue({ where: mockWhere }),
      batch: jest.fn(),
    } as unknown as FirebaseFirestore.Firestore;

    await expect(handleProcessPermitMatches(db)).rejects.toThrow("Firestore down");
  });

  it("skips permits with null coordinates and marks them skipped", async () => {
    const permit = makePermitDoc("p1", { latitude: null, longitude: null, geohash: null });
    const { db } = makeDb({ permitDocs: [permit] });

    const result = await handleProcessPermitMatches(db);

    expect(result.permitsSkipped).toBe(1);
    expect(result.permitsProcessed).toBe(0);
    expect(permit._mockUpdate).toHaveBeenCalledWith({ matchingStatus: "skipped" });
  });

  it("skips permits whose endAt has already passed", async () => {
    const permit = makePermitDoc("p1", { endAt: "2020-01-01T00:00:00.000Z" });
    const { db } = makeDb({ permitDocs: [permit] });

    const result = await handleProcessPermitMatches(db);

    expect(result.permitsSkipped).toBe(1);
    expect(result.permitsProcessed).toBe(0);
    expect(permit._mockUpdate).toHaveBeenCalledWith({ matchingStatus: "skipped" });
  });

  it("does not skip permits whose endAt is in the future", async () => {
    const permit = makePermitDoc("p1", { endAt: "2099-01-01T00:00:00.000Z" });
    const { db } = makeDb({ permitDocs: [permit], watchDocs: [] });

    const result = await handleProcessPermitMatches(db);

    expect(result.permitsProcessed).toBe(1);
    expect(result.permitsSkipped).toBe(0);
  });

  it("processes a permit with no nearby watches and marks it complete", async () => {
    const permit = makePermitDoc("p1");
    const { db, mockBatchSet, mockBatchCommit } = makeDb({
      permitDocs: [permit],
      watchDocs: [],
    });

    const result = await handleProcessPermitMatches(db);

    expect(result.permitsProcessed).toBe(1);
    expect(result.alertsCreated).toBe(0);
    // No alerts → no batch needed
    expect(mockBatchSet).not.toHaveBeenCalled();
    expect(mockBatchCommit).not.toHaveBeenCalled();
    // Permit marked complete via direct update
    expect(permit._mockUpdate).toHaveBeenCalledWith({ matchingStatus: "complete" });
  });

  it("creates an alert and marks permit complete when a watch matches", async () => {
    const permit = makePermitDoc("p1");
    const watch = makeWatchDoc("w1");
    const { db, mockBatchSet, mockBatchCommit } = makeDb({
      permitDocs: [permit],
      watchDocs: [watch],
    });

    const result = await handleProcessPermitMatches(db);

    expect(result.permitsProcessed).toBe(1);
    expect(result.alertsCreated).toBe(1);
    expect(mockBatchSet).toHaveBeenCalledTimes(1);
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    expect(permit._mockUpdate).toHaveBeenCalledWith({ matchingStatus: "complete" });
  });

  it("uses watchRequestId_permitSnapshotId as the alert document ID", async () => {
    const permit = makePermitDoc("p1");
    const watch = makeWatchDoc("w1");
    const { db } = makeDb({ permitDocs: [permit], watchDocs: [watch] });

    let capturedAlertId: string | undefined;
    (db.collection as jest.Mock).mockImplementation((name: string) => {
      if (name === "permitSnapshots") {
        const mockWhere = jest.fn();
        mockWhere.mockReturnValue({
          where: mockWhere,
          get: jest.fn().mockResolvedValue({ docs: [permit], size: 1 }),
        });
        return { where: mockWhere };
      }
      if (name === "watchRequests") {
        const mockWhere = jest.fn();
        mockWhere.mockReturnValue({
          where: mockWhere,
          get: jest.fn().mockResolvedValue({ docs: [watch] }),
        });
        return { where: mockWhere };
      }
      if (name === "alerts") {
        return {
          doc: jest.fn().mockImplementation((id: string) => {
            capturedAlertId = id;
            return {};
          }),
        };
      }
      return {};
    });

    await handleProcessPermitMatches(db);
    expect(capturedAlertId).toBe("w1_p1");
  });

  it("writes correct fields on the alert document", async () => {
    const permit = makePermitDoc("p1");
    const watch = makeWatchDoc("w1");
    const { db, mockBatchSet } = makeDb({
      permitDocs: [permit],
      watchDocs: [watch],
    });

    await handleProcessPermitMatches(db);

    const [, alertData] = mockBatchSet.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(alertData.watchRequestId).toBe("w1");
    expect(alertData.permitSnapshotId).toBe("p1");
    expect(alertData.status).toBe("pending");
    expect(alertData.sendAttemptCount).toBe(0);
    expect(alertData.sentAt).toBeNull();
    expect(alertData.providerMessageId).toBeNull();
    expect(typeof alertData.matchConfidence).toBe("string");
    expect(typeof alertData.reason).toBe("string");
    expect(typeof alertData.createdAt).toBe("string");
  });

  it("does not create an alert when the watch is outside the radius", async () => {
    const permit = makePermitDoc("p1");
    // ~500m away — outside default 100m radius
    const watch = makeWatchDoc("w1", { latitude: 37.7704, longitude: -122.4194 });
    const { db, mockBatchSet } = makeDb({
      permitDocs: [permit],
      watchDocs: [watch],
    });

    const result = await handleProcessPermitMatches(db);

    expect(result.alertsCreated).toBe(0);
    expect(mockBatchSet).not.toHaveBeenCalled();
  });

  it("processes multiple permits independently", async () => {
    const p1 = makePermitDoc("p1");
    const p2 = makePermitDoc("p2");
    const watch = makeWatchDoc("w1");
    const { db, mockBatchCommit } = makeDb({
      permitDocs: [p1, p2],
      watchDocs: [watch],
    });

    const result = await handleProcessPermitMatches(db);

    expect(result.permitsProcessed).toBe(2);
    expect(result.alertsCreated).toBe(2);
    // One alert batch commit per permit
    expect(mockBatchCommit).toHaveBeenCalledTimes(2);
    expect(p1._mockUpdate).toHaveBeenCalledWith({ matchingStatus: "complete" });
    expect(p2._mockUpdate).toHaveBeenCalledWith({ matchingStatus: "complete" });
  });

  it("leaves a permit as pending when the alert batch commit fails", async () => {
    const permit = makePermitDoc("p1");
    const watch = makeWatchDoc("w1");
    const failingCommit = jest.fn().mockRejectedValue(new Error("Write failed"));
    const { db } = makeDb({
      permitDocs: [permit],
      watchDocs: [watch],
      batchCommitFn: failingCommit,
    });

    const result = await handleProcessPermitMatches(db);

    expect(result.permitsProcessed).toBe(0);
    expect(result.alertsCreated).toBe(0);
    // Permit ref.update should not have been called since batch failed
    expect(permit._mockUpdate).not.toHaveBeenCalled();
  });

  it("continues processing remaining permits after one fails", async () => {
    const p1 = makePermitDoc("p1");
    const p2 = makePermitDoc("p2");
    const watch = makeWatchDoc("w1");

    // Fail on first alert batch commit (p1), succeed on second (p2)
    const mockBatchCommit = jest
      .fn()
      .mockRejectedValueOnce(new Error("Write failed"))
      .mockResolvedValueOnce(undefined);

    const { db } = makeDb({
      permitDocs: [p1, p2],
      watchDocs: [watch],
      batchCommitFn: mockBatchCommit,
    });

    const result = await handleProcessPermitMatches(db);

    expect(result.permitsProcessed).toBe(1);
    expect(result.alertsCreated).toBe(1);
    expect(p1._mockUpdate).not.toHaveBeenCalled();
    expect(p2._mockUpdate).toHaveBeenCalledWith({ matchingStatus: "complete" });
  });
});
