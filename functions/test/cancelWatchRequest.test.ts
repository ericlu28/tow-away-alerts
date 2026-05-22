import { handleCancelWatchRequest } from "../src/http/cancelWatchRequest";
import { verifyCancelToken } from "../src/lib/verificationToken";

jest.mock("../src/lib/verificationToken");

const mockVerify = verifyCancelToken as jest.MockedFunction<typeof verifyCancelToken>;

// ── Fixtures ──────────────────────────────────────────────────────────────────

const WATCH_ID = "test-watch-id";
const SECRET = "test-secret";
const VALID_TOKEN = "valid.cancel.token";
const VALID_PAYLOAD = { watchRequestId: WATCH_ID, expiresAt: "2026-07-21T00:00:00.000Z" };

// Creates a fresh set of Firestore mock functions for each test.
// By default the doc exists and has status "active".
function makeDb(opts: { docExists?: boolean; docStatus?: string } = {}) {
  const { docExists = true, docStatus = "active" } = opts;

  const mockUpdate = jest.fn().mockResolvedValue(undefined);
  const mockGet = jest.fn().mockResolvedValue({
    exists: docExists,
    data: () => (docExists ? { status: docStatus } : undefined),
  });
  const mockDoc = jest.fn().mockReturnValue({ get: mockGet, update: mockUpdate });
  const mockCollection = jest.fn().mockReturnValue({ doc: mockDoc });
  const db = { collection: mockCollection } as unknown as FirebaseFirestore.Firestore;

  return { db, mockGet, mockUpdate, mockDoc, mockCollection };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("handleCancelWatchRequest", () => {
  beforeEach(() => {
    mockVerify.mockReturnValue(VALID_PAYLOAD);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  // ── Configuration guard ─────────────────────────────────────────────────────

  it("returns 500 when the verification secret is not configured", async () => {
    const { db } = makeDb();
    const result = await handleCancelWatchRequest(db, VALID_TOKEN, "");
    expect(result.statusCode).toBe(500);
    expect(mockVerify).not.toHaveBeenCalled();
  });

  // ── Token validation ────────────────────────────────────────────────────────

  it("returns 400 when token is undefined", async () => {
    const { db } = makeDb();
    const result = await handleCancelWatchRequest(db, undefined, SECRET);
    expect(result.statusCode).toBe(400);
    expect((result.body as { error: string }).error).toMatch(/missing/i);
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("returns 400 when token is an empty string", async () => {
    const { db } = makeDb();
    const result = await handleCancelWatchRequest(db, "", SECRET);
    expect(result.statusCode).toBe(400);
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("returns 400 when the token is invalid or expired", async () => {
    mockVerify.mockReturnValue(null);
    const { db } = makeDb();
    const result = await handleCancelWatchRequest(db, "bad.token", SECRET);
    expect(result.statusCode).toBe(400);
    expect((result.body as { error: string }).error).toMatch(/invalid|expired/i);
  });

  it("passes the token and secret to verifyCancelToken", async () => {
    const { db } = makeDb();
    await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect(mockVerify).toHaveBeenCalledWith(VALID_TOKEN, SECRET);
  });

  // ── Firestore lookup ────────────────────────────────────────────────────────

  it("returns 404 when the watch request document does not exist", async () => {
    const { db } = makeDb({ docExists: false });
    const result = await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(404);
    expect((result.body as { error: string }).error).toMatch(/not found/i);
  });

  it("looks up the document using the watchRequestId from the token payload", async () => {
    const { db, mockDoc } = makeDb();
    await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect(mockDoc).toHaveBeenCalledWith(WATCH_ID);
  });

  it("returns 500 when Firestore get fails", async () => {
    const { db, mockGet } = makeDb();
    mockGet.mockRejectedValue(new Error("Firestore unavailable"));
    const result = await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(500);
    expect((result.body as { error: string }).error).not.toMatch(/Firestore/i);
  });

  // ── Status checks ───────────────────────────────────────────────────────────

  it("returns 200 without updating when the watch is already canceled", async () => {
    const { db, mockUpdate } = makeDb({ docStatus: "canceled" });
    const result = await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(200);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("returns 400 when the watch is expired", async () => {
    const { db } = makeDb({ docStatus: "expired" });
    const result = await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(400);
    expect((result.body as { error: string }).error).toMatch(/expired/i);
  });

  // ── Happy path ──────────────────────────────────────────────────────────────

  it("returns 200 with a success message when the watch is active", async () => {
    const { db } = makeDb({ docStatus: "active" });
    const result = await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(200);
    expect((result.body as { message: string }).message).toMatch(/canceled/i);
  });

  it("returns 200 and updates Firestore when the watch is unverified", async () => {
    const { db, mockUpdate } = makeDb({ docStatus: "unverified" });
    const result = await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(200);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    const updateArg = mockUpdate.mock.calls[0][0] as Record<string, unknown>;
    expect(updateArg.status).toBe("canceled");
    expect(new Date(updateArg.updatedAt as string).toISOString()).toBe(updateArg.updatedAt);
  });

  it("calls Firestore update with status 'canceled' and updatedAt", async () => {
    const { db, mockUpdate } = makeDb({ docStatus: "active" });
    await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    const updateArg = mockUpdate.mock.calls[0][0] as Record<string, unknown>;
    expect(updateArg.status).toBe("canceled");
    expect(new Date(updateArg.updatedAt as string).toISOString()).toBe(updateArg.updatedAt);
  });

  // ── Firestore update failure ────────────────────────────────────────────────

  it("returns 500 when Firestore update fails", async () => {
    const { db, mockUpdate } = makeDb();
    mockUpdate.mockRejectedValue(new Error("Write quota exceeded"));
    const result = await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(500);
  });

  it("does not expose internal error details on Firestore update failure", async () => {
    const { db, mockUpdate } = makeDb();
    mockUpdate.mockRejectedValue(new Error("Write quota exceeded"));
    const result = await handleCancelWatchRequest(db, VALID_TOKEN, SECRET);
    expect((result.body as { error: string }).error).not.toMatch(/quota/i);
    expect((result.body as { error: string }).error).not.toMatch(/Firestore/i);
  });
});
