import { handleVerifyWatchRequest } from "../src/http/verifyWatchRequest";
import { verifyVerificationToken } from "../src/lib/verificationToken";

jest.mock("../src/lib/verificationToken");

const mockVerify = verifyVerificationToken as jest.MockedFunction<
  typeof verifyVerificationToken
>;

// ── Fixtures ──────────────────────────────────────────────────────────────────

const WATCH_ID = "test-watch-id";
const SECRET = "test-secret";
const VALID_TOKEN = "valid.token";
const VALID_PAYLOAD = { watchRequestId: WATCH_ID, expiresAt: "2026-07-21T00:00:00.000Z" };

// Creates a fresh set of Firestore mock functions for each test.
// By default the doc exists and has status "unverified".
function makeDb(opts: { docExists?: boolean; docStatus?: string } = {}) {
  const { docExists = true, docStatus = "unverified" } = opts;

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

describe("handleVerifyWatchRequest", () => {
  beforeEach(() => {
    mockVerify.mockReturnValue(VALID_PAYLOAD);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  // ── Configuration guard ─────────────────────────────────────────────────────

  it("returns 500 when the verification secret is not configured", async () => {
    const { db } = makeDb();
    const result = await handleVerifyWatchRequest(db, VALID_TOKEN, "");
    expect(result.statusCode).toBe(500);
    expect(mockVerify).not.toHaveBeenCalled();
  });

  // ── Token validation ────────────────────────────────────────────────────────

  it("returns 400 when token is undefined", async () => {
    const { db } = makeDb();
    const result = await handleVerifyWatchRequest(db, undefined, SECRET);
    expect(result.statusCode).toBe(400);
    expect((result.body as { error: string }).error).toMatch(/missing/i);
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("returns 400 when token is an empty string", async () => {
    const { db } = makeDb();
    const result = await handleVerifyWatchRequest(db, "", SECRET);
    expect(result.statusCode).toBe(400);
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("returns 400 when the token is invalid or expired", async () => {
    mockVerify.mockReturnValue(null);
    const { db } = makeDb();
    const result = await handleVerifyWatchRequest(db, "bad.token", SECRET);
    expect(result.statusCode).toBe(400);
    expect((result.body as { error: string }).error).toMatch(/invalid|expired/i);
  });

  it("passes the token and secret to verifyVerificationToken", async () => {
    const { db } = makeDb();
    await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect(mockVerify).toHaveBeenCalledWith(VALID_TOKEN, SECRET);
  });

  // ── Firestore lookup ────────────────────────────────────────────────────────

  it("returns 404 when the watch request document does not exist", async () => {
    const { db } = makeDb({ docExists: false });
    const result = await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(404);
    expect((result.body as { error: string }).error).toMatch(/not found/i);
  });

  it("looks up the document using the watchRequestId from the token payload", async () => {
    const { db, mockDoc } = makeDb();
    await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect(mockDoc).toHaveBeenCalledWith(WATCH_ID);
  });

  it("returns 500 when Firestore get fails", async () => {
    const { db, mockGet } = makeDb();
    mockGet.mockRejectedValue(new Error("Firestore unavailable"));
    const result = await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(500);
    expect((result.body as { error: string }).error).not.toMatch(/Firestore/i);
  });

  // ── Status checks ───────────────────────────────────────────────────────────

  it("returns 200 without updating when the watch is already active", async () => {
    const { db, mockUpdate } = makeDb({ docStatus: "active" });
    const result = await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(200);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("returns 400 when the watch is canceled", async () => {
    const { db } = makeDb({ docStatus: "canceled" });
    const result = await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(400);
    expect((result.body as { error: string }).error).toMatch(/no longer/i);
  });

  it("returns 400 when the watch is expired", async () => {
    const { db } = makeDb({ docStatus: "expired" });
    const result = await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(400);
  });

  // ── Happy path ──────────────────────────────────────────────────────────────

  it("returns 200 with a success message when the watch is unverified", async () => {
    const { db } = makeDb();
    const result = await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(200);
    expect((result.body as { message: string }).message).toMatch(/active/i);
  });

  it("calls Firestore update with status 'active'", async () => {
    const { db, mockUpdate } = makeDb();
    await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    const updateArg = mockUpdate.mock.calls[0][0] as Record<string, unknown>;
    expect(updateArg.status).toBe("active");
  });

  it("sets emailVerifiedAt, expiresAt, and updatedAt as ISO strings", async () => {
    const { db, mockUpdate } = makeDb();
    await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    const updateArg = mockUpdate.mock.calls[0][0] as Record<string, string>;
    expect(new Date(updateArg.emailVerifiedAt).toISOString()).toBe(updateArg.emailVerifiedAt);
    expect(new Date(updateArg.expiresAt).toISOString()).toBe(updateArg.expiresAt);
    expect(new Date(updateArg.updatedAt).toISOString()).toBe(updateArg.updatedAt);
  });

  it("sets expiresAt approximately 30 days from now", async () => {
    const before = Date.now();
    const { db, mockUpdate } = makeDb();
    await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    const after = Date.now();

    const updateArg = mockUpdate.mock.calls[0][0] as Record<string, string>;
    const expiresAtMs = new Date(updateArg.expiresAt).getTime();
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

    expect(expiresAtMs).toBeGreaterThanOrEqual(before + thirtyDaysMs);
    expect(expiresAtMs).toBeLessThanOrEqual(after + thirtyDaysMs);
  });

  // ── Firestore update failure ────────────────────────────────────────────────

  it("returns 500 when Firestore update fails", async () => {
    const { db, mockUpdate } = makeDb();
    mockUpdate.mockRejectedValue(new Error("Write quota exceeded"));
    const result = await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect(result.statusCode).toBe(500);
  });

  it("does not expose internal error details on Firestore update failure", async () => {
    const { db, mockUpdate } = makeDb();
    mockUpdate.mockRejectedValue(new Error("Write quota exceeded"));
    const result = await handleVerifyWatchRequest(db, VALID_TOKEN, SECRET);
    expect((result.body as { error: string }).error).not.toMatch(/quota/i);
    expect((result.body as { error: string }).error).not.toMatch(/Firestore/i);
  });
});
