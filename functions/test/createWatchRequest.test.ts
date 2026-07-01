import { handleCreateWatchRequest, CreateWatchOpts } from "../src/http/createWatchRequest";
import { geocodeAddress } from "../src/lib/geocode";
import { sendEmail } from "../src/lib/sendEmail";
import { DEFAULT_FUNCTIONS_BASE_URL } from "../../shared/constants";

jest.mock("../src/lib/geocode");
jest.mock("../src/lib/sendEmail");

const mockGeocode = geocodeAddress as jest.MockedFunction<typeof geocodeAddress>;
const mockSendEmail = sendEmail as jest.MockedFunction<typeof sendEmail>;

// ── Fixtures ─────────────────────────────────────────────────────────────────

const OPTS: CreateWatchOpts = {
  mapboxToken: "mapbox-token",
  resendApiKey: "resend-key",
  fromEmail: "alerts@example.com",
  verificationSecret: "test-secret",
  baseUrl: DEFAULT_FUNCTIONS_BASE_URL,
};

const GEOCODE_RESULT = {
  lat: 37.7749,
  lng: -122.4194,
  normalizedAddress:
    "123 Market Street, San Francisco, California 94103, United States",
};

const VALID_BODY = {
  address: "123 Market St, San Francisco, CA",
  email: "user@example.com",
  vehicleNotes: "Blue Honda",
};

// Creates a fresh set of Firestore mock functions for each test
function makeDb() {
  const mockSet = jest.fn().mockResolvedValue(undefined);
  const mockDelete = jest.fn().mockResolvedValue(undefined);
  const mockDoc = jest
    .fn()
    .mockReturnValue({ id: "test-watch-id", set: mockSet, delete: mockDelete });
  const mockCollection = jest.fn().mockReturnValue({ doc: mockDoc });
  const db = { collection: mockCollection } as unknown as FirebaseFirestore.Firestore;
  return { db, mockSet, mockDelete, mockDoc, mockCollection };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("handleCreateWatchRequest", () => {
  beforeEach(() => {
    mockGeocode.mockResolvedValue(GEOCODE_RESULT);
    mockSendEmail.mockResolvedValue("mock-resend-id");
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  // ── Configuration guard ───────────────────────────────────────────────────

  it("returns 500 when the verification secret is not configured", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(
      db,
      VALID_BODY,
      { ...OPTS, verificationSecret: "" }
    );
    expect(result.statusCode).toBe(500);
    expect(mockGeocode).not.toHaveBeenCalled();
  });

  // ── Input validation ──────────────────────────────────────────────────────

  it("returns 400 when address is missing", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(
      db,
      { email: "user@example.com" },
      OPTS
    );
    expect(result.statusCode).toBe(400);
    expect((result.body as { error: string }).error).toMatch(/address/i);
  });

  it("returns 400 when address is an empty string", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(
      db,
      { address: "   ", email: "user@example.com" },
      OPTS
    );
    expect(result.statusCode).toBe(400);
  });

  it("returns 400 when email is missing", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(
      db,
      { address: "123 Market St" },
      OPTS
    );
    expect(result.statusCode).toBe(400);
    expect((result.body as { error: string }).error).toMatch(/email/i);
  });

  it("returns 400 when email is invalid", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(
      db,
      { address: "123 Market St", email: "not-an-email" },
      OPTS
    );
    expect(result.statusCode).toBe(400);
  });

  it("accepts a plus-tagged email address (test+tag@example.co.uk)", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(
      db,
      { address: "123 Market St, San Francisco, CA", email: "test+tag@example.co.uk" },
      OPTS
    );
    expect(result.statusCode).not.toBe(400);
  });

  it("accepts an email with a subdomain (user@subdomain.example.com)", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(
      db,
      { address: "123 Market St, San Francisco, CA", email: "user@subdomain.example.com" },
      OPTS
    );
    expect(result.statusCode).not.toBe(400);
  });

  it("rejects an email with no local part (@nodomain.com)", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(
      db,
      { address: "123 Market St", email: "@nodomain.com" },
      OPTS
    );
    expect(result.statusCode).toBe(400);
  });

  it("rejects an email with no @ sign (noatsign.com)", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(
      db,
      { address: "123 Market St", email: "noatsign.com" },
      OPTS
    );
    expect(result.statusCode).toBe(400);
  });

  it("returns 400 for a non-object body", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(db, "plain string", OPTS);
    expect(result.statusCode).toBe(400);
  });

  // ── Geocoding ─────────────────────────────────────────────────────────────

  it("returns 422 when geocoding returns null", async () => {
    mockGeocode.mockResolvedValue(null);
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(db, VALID_BODY, OPTS);
    expect(result.statusCode).toBe(422);
    expect((result.body as { error: string }).error).toMatch(/address/i);
  });

  it("passes the trimmed address and mapboxToken to geocodeAddress", async () => {
    const { db } = makeDb();
    await handleCreateWatchRequest(
      db,
      { ...VALID_BODY, address: "  123 Market St  " },
      OPTS
    );
    expect(mockGeocode).toHaveBeenCalledWith("123 Market St", OPTS.mapboxToken);
  });

  // ── Happy path ────────────────────────────────────────────────────────────

  it("returns 201 with watchRequestId and message on success", async () => {
    const { db } = makeDb();
    const result = await handleCreateWatchRequest(db, VALID_BODY, OPTS);

    expect(result.statusCode).toBe(201);
    expect((result.body as { watchRequestId: string }).watchRequestId).toBe(
      "test-watch-id"
    );
    expect((result.body as { message: string }).message).toMatch(/email/i);
  });

  it("writes correct fields to Firestore", async () => {
    const { db, mockSet } = makeDb();
    await handleCreateWatchRequest(db, VALID_BODY, OPTS);

    expect(mockSet).toHaveBeenCalledTimes(1);
    const doc = mockSet.mock.calls[0][0] as Record<string, unknown>;

    expect(doc.email).toBe("user@example.com");
    expect(doc.addressInput).toBe("123 Market St, San Francisco, CA");
    expect(doc.normalizedAddress).toBe(GEOCODE_RESULT.normalizedAddress);
    expect(doc.latitude).toBe(37.7749);
    expect(doc.longitude).toBe(-122.4194);
    expect(doc.status).toBe("unverified");
    expect(doc.vehicleNotes).toBe("Blue Honda");
    expect(doc.radiusMeters).toBe(100);
    expect(doc.emailVerifiedAt).toBeNull();
    expect(doc.expiresAt).toBeNull();
    expect(typeof doc.geohash).toBe("string");
    expect((doc.geohash as string).length).toBeGreaterThanOrEqual(6);
  });

  it("normalizes email to lowercase", async () => {
    const { db, mockSet } = makeDb();
    await handleCreateWatchRequest(
      db,
      { ...VALID_BODY, email: "User@Example.COM" },
      OPTS
    );
    const doc = mockSet.mock.calls[0][0] as Record<string, unknown>;
    expect(doc.email).toBe("user@example.com");
  });

  it("stores null vehicleNotes when not provided", async () => {
    const { db, mockSet } = makeDb();
    const { vehicleNotes: _v, ...bodyWithoutNotes } = VALID_BODY;
    await handleCreateWatchRequest(db, bodyWithoutNotes, OPTS);
    const doc = mockSet.mock.calls[0][0] as Record<string, unknown>;
    expect(doc.vehicleNotes).toBeNull();
  });

  it("stores null vehicleNotes when provided as whitespace only", async () => {
    const { db, mockSet } = makeDb();
    await handleCreateWatchRequest(db, { ...VALID_BODY, vehicleNotes: "   " }, OPTS);
    const doc = mockSet.mock.calls[0][0] as Record<string, unknown>;
    expect(doc.vehicleNotes).toBeNull();
  });

  // ── Verification email ────────────────────────────────────────────────────

  it("sends verification email with correct recipient and subject", async () => {
    const { db } = makeDb();
    await handleCreateWatchRequest(db, VALID_BODY, OPTS);

    const [emailOpts] = mockSendEmail.mock.calls[0];
    expect(emailOpts.to).toBe("user@example.com");
    expect(emailOpts.subject).toContain(GEOCODE_RESULT.normalizedAddress);
  });

  it("includes a well-formed verifyWatchRequest URL in both html and text", async () => {
    const { db } = makeDb();
    await handleCreateWatchRequest(db, VALID_BODY, OPTS);

    const [emailOpts] = mockSendEmail.mock.calls[0];
    const expectedPrefix = `${OPTS.baseUrl}/verify?token=`;
    expect(emailOpts.html).toContain(expectedPrefix);
    expect(emailOpts.text).toContain(expectedPrefix);
  });

  it("includes a cancel URL in both html and text so users can opt out before any alert", async () => {
    const { db } = makeDb();
    await handleCreateWatchRequest(db, VALID_BODY, OPTS);

    const [emailOpts] = mockSendEmail.mock.calls[0];
    const expectedPrefix = `${OPTS.baseUrl}/cancel?token=`;
    expect(emailOpts.html).toContain(expectedPrefix);
    expect(emailOpts.text).toContain(expectedPrefix);
  });

  it("sends email using the configured resendApiKey and fromEmail", async () => {
    const { db } = makeDb();
    await handleCreateWatchRequest(db, VALID_BODY, OPTS);

    const [, apiKey, fromEmail] = mockSendEmail.mock.calls[0];
    expect(apiKey).toBe(OPTS.resendApiKey);
    expect(fromEmail).toBe(OPTS.fromEmail);
  });

  // ── Rollback on email failure ─────────────────────────────────────────────

  it("returns 500 without rollback when Firestore set itself fails", async () => {
    const { db, mockSet, mockDelete } = makeDb();
    mockSet.mockRejectedValue(new Error("Firestore unavailable"));

    const result = await handleCreateWatchRequest(db, VALID_BODY, OPTS);

    expect(result.statusCode).toBe(500);
    expect(mockSet).toHaveBeenCalledTimes(1);
    // docWritten was never set to true, so no delete should be attempted
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it("deletes the Firestore document when sendEmail throws", async () => {
    mockSendEmail.mockRejectedValue(new Error("Resend is down"));
    const { db, mockSet, mockDelete } = makeDb();

    const result = await handleCreateWatchRequest(db, VALID_BODY, OPTS);

    expect(result.statusCode).toBe(500);
    expect(mockSet).toHaveBeenCalledTimes(1);
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });

  it("returns 500 without exposing internal error details", async () => {
    mockSendEmail.mockRejectedValue(new Error("Resend API key is invalid"));
    const { db } = makeDb();

    const result = await handleCreateWatchRequest(db, VALID_BODY, OPTS);

    expect(result.statusCode).toBe(500);
    // The user-facing error should be generic, not reveal the underlying cause
    expect((result.body as { error: string }).error).not.toContain("Resend");
    expect((result.body as { error: string }).error).not.toContain("invalid");
  });
});
