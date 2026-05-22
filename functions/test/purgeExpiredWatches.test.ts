import { handlePurgeExpiredWatches } from "../src/jobs/purgeExpiredWatches";

// ── Firestore mock helpers ────────────────────────────────────────────────────

function makeDocRef(id: string) {
  return { id, ref: { id } };
}

/**
 * Builds a minimal Firestore mock that returns controlled query snapshots.
 * expiredDocs  — docs returned for the "active + expiresAt <= now" query
 * unverifiedDocs — docs returned for the "unverified + createdAt <= cutoff" query
 */
function makeDb(opts: {
  expiredDocs?: { id: string }[];
  unverifiedDocs?: { id: string }[];
  batchCommitFn?: jest.Mock;
} = {}) {
  const { expiredDocs = [], unverifiedDocs = [], batchCommitFn } = opts;

  const mockBatchCommit = batchCommitFn ?? jest.fn().mockResolvedValue(undefined);
  const mockBatchUpdate = jest.fn();
  const mockBatchDelete = jest.fn();
  const mockBatch = jest.fn().mockReturnValue({
    update: mockBatchUpdate,
    delete: mockBatchDelete,
    commit: mockBatchCommit,
  });

  // Build mock query results. The query is chained:
  // collection().where().where().get()
  // We track call count to distinguish the two queries.
  let queryCallCount = 0;
  const mockGet = jest.fn().mockImplementation(() => {
    const docs = queryCallCount === 0 ? expiredDocs : unverifiedDocs;
    queryCallCount++;
    return Promise.resolve({ docs });
  });

  const mockWhere = jest.fn();
  mockWhere.mockReturnValue({ where: mockWhere, get: mockGet });
  const mockCollection = jest.fn().mockReturnValue({ where: mockWhere });
  const db = {
    collection: mockCollection,
    batch: mockBatch,
  } as unknown as FirebaseFirestore.Firestore;

  return { db, mockBatchUpdate, mockBatchDelete, mockBatchCommit, mockGet };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("handlePurgeExpiredWatches", () => {
  it("returns zero counts when there is nothing to purge", async () => {
    const { db } = makeDb();
    const result = await handlePurgeExpiredWatches(db);
    expect(result).toEqual({ expired: 0, deleted: 0 });
  });

  it("marks active watches with past expiresAt as expired", async () => {
    const { db, mockBatchUpdate, mockBatchCommit } = makeDb({
      expiredDocs: [makeDocRef("watch-1"), makeDocRef("watch-2")],
    });

    const result = await handlePurgeExpiredWatches(db);

    expect(result.expired).toBe(2);
    expect(mockBatchUpdate).toHaveBeenCalledTimes(2);
    const [, fields] = mockBatchUpdate.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(fields.status).toBe("expired");
    expect(new Date(fields.updatedAt as string).toISOString()).toBe(fields.updatedAt);
    expect(mockBatchCommit).toHaveBeenCalled();
  });

  it("deletes stale unverified watches", async () => {
    const { db, mockBatchDelete, mockBatchCommit } = makeDb({
      unverifiedDocs: [makeDocRef("watch-3")],
    });

    const result = await handlePurgeExpiredWatches(db);

    expect(result.deleted).toBe(1);
    expect(mockBatchDelete).toHaveBeenCalledTimes(1);
    expect(mockBatchCommit).toHaveBeenCalled();
  });

  it("handles both passes in the same run", async () => {
    const { db, mockBatchUpdate, mockBatchDelete } = makeDb({
      expiredDocs: [makeDocRef("watch-1")],
      unverifiedDocs: [makeDocRef("watch-2")],
    });

    const result = await handlePurgeExpiredWatches(db);

    expect(result).toEqual({ expired: 1, deleted: 1 });
    expect(mockBatchUpdate).toHaveBeenCalledTimes(1);
    expect(mockBatchDelete).toHaveBeenCalledTimes(1);
  });

  it("does not commit a batch when there are no docs to process", async () => {
    const { db, mockBatchCommit } = makeDb();
    await handlePurgeExpiredWatches(db);
    expect(mockBatchCommit).not.toHaveBeenCalled();
  });

  it("splits docs across multiple batches when count exceeds batchSize", async () => {
    const docs = [makeDocRef("w1"), makeDocRef("w2"), makeDocRef("w3")];
    const { db, mockBatchUpdate, mockBatchCommit } = makeDb({ expiredDocs: docs });

    // batchSize=2 forces two commits: [w1,w2] then [w3]
    const result = await handlePurgeExpiredWatches(db, 2);

    expect(result.expired).toBe(3);
    expect(mockBatchUpdate).toHaveBeenCalledTimes(3);
    expect(mockBatchCommit).toHaveBeenCalledTimes(2);
  });

  it("throws when Firestore queries fail", async () => {
    const mockGet = jest.fn().mockRejectedValue(new Error("Firestore unavailable"));
    const mockWhere = jest.fn();
    mockWhere.mockReturnValue({ where: mockWhere, get: mockGet });
    const mockCollection = jest.fn().mockReturnValue({ where: mockWhere });
    const mockBatch = jest.fn().mockReturnValue({
      update: jest.fn(),
      delete: jest.fn(),
      commit: jest.fn(),
    });
    const db = { collection: mockCollection, batch: mockBatch } as unknown as FirebaseFirestore.Firestore;

    await expect(handlePurgeExpiredWatches(db)).rejects.toThrow("Firestore unavailable");
  });

  it("throws when a batch commit fails", async () => {
    const failingCommit = jest.fn().mockRejectedValue(new Error("Batch write failed"));
    const { db } = makeDb({
      expiredDocs: [makeDocRef("watch-1")],
      batchCommitFn: failingCommit,
    });

    await expect(handlePurgeExpiredWatches(db)).rejects.toThrow("Batch write failed");
  });
});
