import { computeContentHash, upsertPermits, tombstoneRemovedPermits, UpsertSummary } from "../src/jobs/pollPermits";
import { NormalizedPermit } from "../src/lib/normalizePermit";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePermit(overrides: Partial<NormalizedPermit> = {}): NormalizedPermit {
  return {
    sourceId: "347841-1069000",
    sourceType: "sftu-nd43",
    rawStatus: "Construction - Private",
    startAt: "2025-07-21T07:00:00-08:00",
    endAt: "2026-05-31T18:00:00-08:00",
    streetName: "20TH ST",
    crossStreetFrom: "DIAMOND ST",
    crossStreetTo: "EUREKA ST",
    sideOfStreet: "N",
    fullText: "20TH ST: DIAMOND ST to EUREKA ST (4400 - 4499)",
    latitude: 37.757,
    longitude: -122.437,
    geohash: "9q8yyt5",
    isActive: true,
    matchingStatus: "pending",
    rawPayload: { signid: "347841", cnn: "1069000" },
    ...overrides,
  };
}

type BatchOp =
  | { type: "set"; id: string; data: Record<string, unknown> }
  | { type: "update"; id: string; data: Record<string, unknown> };

function makeMockDb(existingDocs: Map<string, Record<string, unknown>> = new Map()) {
  const ops: BatchOp[] = [];

  const mockBatch = {
    set: jest.fn((ref: { id: string }, data: Record<string, unknown>) => {
      ops.push({ type: "set", id: ref.id, data });
    }),
    update: jest.fn((ref: { id: string }, data: Record<string, unknown>) => {
      ops.push({ type: "update", id: ref.id, data });
    }),
    commit: jest.fn().mockResolvedValue(undefined),
  };

  const db = {
    collection: jest.fn().mockReturnValue({
      doc: jest.fn((id: string) => ({ id })),
    }),
    batch: jest.fn().mockReturnValue(mockBatch),
    getAll: jest.fn((...refs: Array<{ id: string }>) =>
      Promise.resolve(
        refs.map((ref) => {
          const data = existingDocs.get(ref.id);
          return { exists: data !== undefined, data: () => data, id: ref.id };
        })
      )
    ),
    _ops: ops,
    _batch: mockBatch,
  };

  return db as unknown as FirebaseFirestore.Firestore & {
    _ops: BatchOp[];
    _batch: typeof mockBatch;
  };
}

/** Minimal mock for tombstoneRemovedPermits — only needs where().get() and batch(). */
function makeTombstoneMockDb(activeDocIds: string[]) {
  const ops: Array<{ type: "update"; id: string; data: Record<string, unknown> }> = [];

  const mockBatch = {
    update: jest.fn((ref: { id: string }, data: Record<string, unknown>) => {
      ops.push({ type: "update", id: ref.id, data });
    }),
    commit: jest.fn().mockResolvedValue(undefined),
  };

  const db = {
    collection: jest.fn().mockReturnValue({
      where: jest.fn().mockReturnValue({
        get: jest.fn().mockResolvedValue({
          docs: activeDocIds.map((id) => ({
            id,
            ref: { id },
          })),
        }),
      }),
    }),
    batch: jest.fn().mockReturnValue(mockBatch),
    _ops: ops,
    _batch: mockBatch,
  };

  return db as unknown as FirebaseFirestore.Firestore & {
    _ops: typeof ops;
    _batch: typeof mockBatch;
  };
}

// ---------------------------------------------------------------------------
// computeContentHash
// ---------------------------------------------------------------------------

describe("computeContentHash", () => {
  it("returns the same hash for the same permit", () => {
    const p = makePermit();
    expect(computeContentHash(p)).toBe(computeContentHash(p));
  });

  it("returns a different hash when endAt changes", () => {
    const original = makePermit();
    const changed = makePermit({ endAt: "2027-01-01T18:00:00-08:00" });
    expect(computeContentHash(original)).not.toBe(computeContentHash(changed));
  });

  it("returns a different hash when isActive changes", () => {
    const active = makePermit({ isActive: true });
    const inactive = makePermit({ isActive: false });
    expect(computeContentHash(active)).not.toBe(computeContentHash(inactive));
  });

  it("ignores fields that should not trigger re-matching (rawPayload, matchingStatus)", () => {
    const a = makePermit({ matchingStatus: "pending", rawPayload: { signid: "1" } });
    const b = makePermit({ matchingStatus: "complete", rawPayload: { signid: "2" } });
    expect(computeContentHash(a)).toBe(computeContentHash(b));
  });
});

// ---------------------------------------------------------------------------
// upsertPermits
// ---------------------------------------------------------------------------

describe("upsertPermits", () => {
  it("inserts a new permit with firstSeenAt, lastSeenAt, and _contentHash", async () => {
    const db = makeMockDb();
    const permit = makePermit();

    const summary = await upsertPermits(db, [permit]);

    expect(summary.inserted).toBe(1);
    expect(summary.requeued).toBe(0);
    expect(summary.skipped).toBe(0);

    const setOp = db._ops.find((o) => o.type === "set");
    expect(setOp).toBeDefined();
    expect(setOp!.data).toMatchObject({
      sourceId: permit.sourceId,
      _contentHash: computeContentHash(permit),
    });
    expect(typeof (setOp!.data as Record<string, unknown>).firstSeenAt).toBe("string");
    expect(typeof (setOp!.data as Record<string, unknown>).lastSeenAt).toBe("string");
  });

  it("skips an unchanged permit and only updates lastSeenAt", async () => {
    const permit = makePermit();
    const db = makeMockDb(
      new Map([
        [
          permit.sourceId,
          {
            ...permit,
            firstSeenAt: "2025-01-01T00:00:00.000Z",
            lastSeenAt: "2025-01-01T00:00:00.000Z",
            _contentHash: computeContentHash(permit),
          },
        ],
      ])
    );

    const summary = await upsertPermits(db, [permit]);

    expect(summary.skipped).toBe(1);
    expect(summary.inserted).toBe(0);
    expect(summary.requeued).toBe(0);

    const updateOp = db._ops.find((o) => o.type === "update");
    expect(updateOp).toBeDefined();
    expect(Object.keys(updateOp!.data)).toEqual(["lastSeenAt"]);
  });

  it("updates a changed permit and preserves firstSeenAt", async () => {
    const original = makePermit();
    const firstSeenAt = "2025-01-01T00:00:00.000Z";

    const db = makeMockDb(
      new Map([
        [
          original.sourceId,
          {
            ...original,
            firstSeenAt,
            lastSeenAt: "2025-01-01T00:00:00.000Z",
            _contentHash: computeContentHash(original),
          },
        ],
      ])
    );

    const changed = makePermit({ endAt: "2027-06-01T18:00:00-08:00" });
    const summary = await upsertPermits(db, [changed]);

    expect(summary.requeued).toBe(1);
    expect(summary.inserted).toBe(0);
    expect(summary.skipped).toBe(0);

    const setOp = db._ops.find((o) => o.type === "set");
    expect((setOp!.data as Record<string, unknown>).firstSeenAt).toBe(firstSeenAt);
    expect((setOp!.data as Record<string, unknown>)._contentHash).toBe(
      computeContentHash(changed)
    );
  });

  it("sets matchingStatus to pending when an active permit changes", async () => {
    const original = makePermit({ isActive: true });
    const db = makeMockDb(
      new Map([
        [
          original.sourceId,
          {
            ...original,
            firstSeenAt: "2025-01-01T00:00:00.000Z",
            lastSeenAt: "2025-01-01T00:00:00.000Z",
            _contentHash: computeContentHash(original),
          },
        ],
      ])
    );

    const changed = makePermit({ isActive: true, endAt: "2027-06-01T18:00:00-08:00" });
    await upsertPermits(db, [changed]);

    const setOp = db._ops.find((o) => o.type === "set");
    expect((setOp!.data as Record<string, unknown>).matchingStatus).toBe("pending");
  });

  it("sets matchingStatus to skipped when an inactive permit changes", async () => {
    const original = makePermit({ isActive: false, matchingStatus: "skipped" });
    const db = makeMockDb(
      new Map([
        [
          original.sourceId,
          {
            ...original,
            firstSeenAt: "2025-01-01T00:00:00.000Z",
            lastSeenAt: "2025-01-01T00:00:00.000Z",
            _contentHash: computeContentHash(original),
          },
        ],
      ])
    );

    const changed = makePermit({
      isActive: false,
      matchingStatus: "skipped",
      endAt: "2020-01-01T18:00:00-08:00",
    });
    await upsertPermits(db, [changed]);

    const setOp = db._ops.find((o) => o.type === "set");
    expect((setOp!.data as Record<string, unknown>).matchingStatus).toBe("skipped");
  });

  it("counts failed permits when batch.commit throws", async () => {
    const db = makeMockDb();
    db._batch.commit.mockRejectedValueOnce(new Error("write failed"));

    const permit = makePermit();
    const summary = await upsertPermits(db, [permit]);

    expect(summary.failed).toBe(1);
    expect(summary.inserted).toBe(0);
  });

  it("counts failed permits when getAll throws", async () => {
    const db = makeMockDb();
    (db.getAll as jest.Mock).mockRejectedValueOnce(new Error("Firestore unavailable"));

    const permits = [makePermit(), makePermit({ sourceId: "other-123" })];
    const summary = await upsertPermits(db, permits);

    expect(summary.failed).toBe(2);
    expect(summary.inserted).toBe(0);
    expect(db._batch.commit).not.toHaveBeenCalled();
  });

  it("records partial failure when second batch getAll throws but first succeeds", async () => {
    // BATCH_SIZE is 400; create 401 permits so there are exactly two batches:
    // batch 1 → 400 permits (all new), batch 2 → 1 permit (getAll throws)
    const firstBatch = Array.from({ length: 400 }, (_, i) =>
      makePermit({ sourceId: `permit-${i}` })
    );
    const secondBatch = [makePermit({ sourceId: "permit-400" })];
    const allPermits = [...firstBatch, ...secondBatch];

    const db = makeMockDb(); // no pre-existing docs → first batch will all insert
    // Let the first getAll succeed (default mock), fail on the second call
    (db.getAll as jest.Mock)
      .mockImplementationOnce((...refs: Array<{ id: string }>) =>
        Promise.resolve(
          refs.map((ref) => ({ exists: false, data: () => undefined, id: ref.id }))
        )
      )
      .mockRejectedValueOnce(new Error("Firestore unavailable"));

    const summary = await upsertPermits(db, allPermits);

    expect(summary.inserted).toBe(400);
    expect(summary.failed).toBe(1);
    expect(summary.requeued).toBe(0);
    expect(summary.skipped).toBe(0);
  });

  it("handles a mix of new, unchanged, and changed permits", async () => {
    const newPermit = makePermit({ sourceId: "new-1" });
    const unchanged = makePermit({ sourceId: "unchanged-2" });
    const changed = makePermit({ sourceId: "changed-3" });

    const db = makeMockDb(
      new Map([
        [
          unchanged.sourceId,
          {
            ...unchanged,
            firstSeenAt: "2025-01-01T00:00:00.000Z",
            lastSeenAt: "2025-01-01T00:00:00.000Z",
            _contentHash: computeContentHash(unchanged),
          },
        ],
        [
          changed.sourceId,
          {
            ...changed,
            firstSeenAt: "2025-01-01T00:00:00.000Z",
            lastSeenAt: "2025-01-01T00:00:00.000Z",
            _contentHash: "stale-hash",
          },
        ],
      ])
    );

    const summary = await upsertPermits(db, [
      newPermit,
      unchanged,
      makePermit({ sourceId: "changed-3", endAt: "2027-01-01T18:00:00-08:00" }),
    ]);

    expect(summary).toEqual<UpsertSummary>({
      inserted: 1,
      skipped: 1,
      requeued: 1,
      failed: 0,
    });
  });
});

// ---------------------------------------------------------------------------
// tombstoneRemovedPermits
// ---------------------------------------------------------------------------

describe("tombstoneRemovedPermits", () => {
  it("returns 0 and writes nothing when all active permits are in the fetched set", async () => {
    const db = makeTombstoneMockDb(["permit-A", "permit-B"]);
    const fetched = new Set(["permit-A", "permit-B", "permit-C"]);

    const count = await tombstoneRemovedPermits(db, fetched);

    expect(count).toBe(0);
    expect(db._batch.commit).not.toHaveBeenCalled();
  });

  it("returns 0 when there are no active permits in Firestore", async () => {
    const db = makeTombstoneMockDb([]);
    const count = await tombstoneRemovedPermits(db, new Set(["permit-A"]));

    expect(count).toBe(0);
    expect(db._batch.commit).not.toHaveBeenCalled();
  });

  it("tombstones permits absent from the fetched set", async () => {
    const db = makeTombstoneMockDb(["permit-A", "permit-B", "permit-C"]);
    const fetched = new Set(["permit-A"]); // B and C removed from DataSF

    const count = await tombstoneRemovedPermits(db, fetched);

    expect(count).toBe(2);
    const tombstoned = db._ops.filter((o) => o.type === "update");
    expect(tombstoned).toHaveLength(2);
    expect(tombstoned.map((o) => o.id).sort()).toEqual(["permit-B", "permit-C"]);
    for (const op of tombstoned) {
      expect(op.data).toMatchObject({ isActive: false, matchingStatus: "skipped" });
      expect(typeof op.data.lastSeenAt).toBe("string");
    }
  });

  it("returns 0 gracefully when the Firestore query fails", async () => {
    const db = makeTombstoneMockDb([]);
    (db.collection as jest.Mock).mockReturnValue({
      where: jest.fn().mockReturnValue({
        get: jest.fn().mockRejectedValue(new Error("Firestore unavailable")),
      }),
    });

    const count = await tombstoneRemovedPermits(db, new Set(["permit-A"]));

    expect(count).toBe(0);
  });

  it("returns 0 and logs when batch.commit fails during tombstoning", async () => {
    const db = makeTombstoneMockDb(["permit-A", "permit-B"]);
    db._batch.commit.mockRejectedValueOnce(new Error("write failed"));

    // Neither permit was fetched — both should be tombstoned, but the commit fails
    const count = await tombstoneRemovedPermits(db, new Set());

    // Commit was attempted
    expect(db._batch.commit).toHaveBeenCalledTimes(1);
    // Count reflects only successfully committed tombstones (none)
    expect(count).toBe(0);
  });
});
