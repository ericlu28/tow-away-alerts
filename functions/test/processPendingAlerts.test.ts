import {
  handleProcessPendingAlerts,
  SendAlertOpts,
} from "../src/jobs/processPendingAlerts";
import { sendEmail } from "../src/lib/sendEmail";
import { DEFAULT_FUNCTIONS_BASE_URL } from "../../shared/constants";
import type { Alert } from "../src/types/alert";
import type { WatchRequest } from "../src/types/watchRequest";
import type { PermitSnapshot } from "../src/types/permit";

jest.mock("../src/lib/sendEmail");
const mockSendEmail = sendEmail as jest.MockedFunction<typeof sendEmail>;

// ── Fixtures ──────────────────────────────────────────────────────────────────

const BASE_ALERT: Alert = {
  watchRequestId: "w1",
  permitSnapshotId: "p1",
  matchConfidence: "high",
  reason: "Tow-away permit 0m from your watched address",
  status: "pending",
  createdAt: "2026-05-22T07:05:00.000Z",
  sendAttemptCount: 0,
  sentAt: null,
  providerMessageId: null,
  deliveryStatus: null,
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
  matchingStatus: "complete",
  firstSeenAt: "2026-05-01T00:00:00.000Z",
  lastSeenAt: "2026-05-20T00:00:00.000Z",
  rawPayload: {} as PermitSnapshot["rawPayload"],
};

const VALID_OPTS: SendAlertOpts = {
  resendApiKey: "re_test_key",
  fromEmail: "alerts@example.com",
  cancelSecret: "cancel-secret",
  baseUrl: DEFAULT_FUNCTIONS_BASE_URL,
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeAlertDoc(id: string, overrides: Partial<Alert> = {}) {
  const mockUpdate = jest.fn().mockResolvedValue(undefined);
  return {
    id,
    ref: { update: mockUpdate },
    data: () => ({ ...BASE_ALERT, ...overrides }),
    _mockUpdate: mockUpdate,
  };
}

// Builds a Firestore document snapshot (for .doc().get() lookups)
function makeDocSnapshot(exists: boolean, data?: unknown) {
  return { exists, data: () => data };
}

function makeDb(opts: {
  alertDocs?: ReturnType<typeof makeAlertDoc>[];
  watchSnapshot?: ReturnType<typeof makeDocSnapshot>;
  permitSnapshot?: ReturnType<typeof makeDocSnapshot>;
  alertQueryFn?: jest.Mock;
} = {}) {
  const {
    alertDocs = [],
    watchSnapshot = makeDocSnapshot(true, BASE_WATCH),
    permitSnapshot = makeDocSnapshot(true, BASE_PERMIT),
  } = opts;

  const mockAlertGet =
    opts.alertQueryFn ??
    jest.fn().mockResolvedValue({ docs: alertDocs, size: alertDocs.length });
  const mockAlertWhere = jest.fn().mockReturnValue({ get: mockAlertGet });

  const mockWatchGet = jest.fn().mockResolvedValue(watchSnapshot);
  const mockWatchDoc = jest.fn().mockReturnValue({ get: mockWatchGet });

  const mockPermitGet = jest.fn().mockResolvedValue(permitSnapshot);
  const mockPermitDoc = jest.fn().mockReturnValue({ get: mockPermitGet });

  const mockCollection = jest.fn().mockImplementation((name: string) => {
    if (name === "alerts") return { where: mockAlertWhere };
    if (name === "watchRequests") return { doc: mockWatchDoc };
    if (name === "permitSnapshots") return { doc: mockPermitDoc };
    return {};
  });

  const db = {
    collection: mockCollection,
  } as unknown as FirebaseFirestore.Firestore;

  return { db, mockAlertGet, mockWatchGet, mockPermitGet };
}

// ── handleProcessPendingAlerts ────────────────────────────────────────────────

describe("handleProcessPendingAlerts", () => {
  beforeEach(() => {
    mockSendEmail.mockResolvedValue("mock-resend-id");
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  // ── Configuration guard ───────────────────────────────────────────────────

  it("throws when resendApiKey is missing", async () => {
    const { db } = makeDb();
    await expect(
      handleProcessPendingAlerts(db, { ...VALID_OPTS, resendApiKey: "" })
    ).rejects.toThrow("missing required configuration");
  });

  it("throws when fromEmail is missing", async () => {
    const { db } = makeDb();
    await expect(
      handleProcessPendingAlerts(db, { ...VALID_OPTS, fromEmail: "" })
    ).rejects.toThrow("missing required configuration");
  });

  it("throws when cancelSecret is missing", async () => {
    const { db } = makeDb();
    await expect(
      handleProcessPendingAlerts(db, { ...VALID_OPTS, cancelSecret: "" })
    ).rejects.toThrow("missing required configuration");
  });

  it("throws when baseUrl is missing", async () => {
    const { db } = makeDb();
    await expect(
      handleProcessPendingAlerts(db, { ...VALID_OPTS, baseUrl: "" })
    ).rejects.toThrow("missing required configuration");
  });

  // ── Query failures ────────────────────────────────────────────────────────

  it("returns zero counts when there are no pending alerts", async () => {
    const { db } = makeDb();
    const result = await handleProcessPendingAlerts(db, VALID_OPTS);
    expect(result).toEqual({ alertsProcessed: 0, alertsSent: 0, alertsFailed: 0 });
  });

  it("throws when the alert query fails", async () => {
    const { db } = makeDb({
      alertQueryFn: jest.fn().mockRejectedValue(new Error("Firestore down")),
    });
    await expect(handleProcessPendingAlerts(db, VALID_OPTS)).rejects.toThrow(
      "Firestore down"
    );
  });

  // ── Watch/permit fetch failures ───────────────────────────────────────────

  it("leaves alert pending (does not count it) when watch/permit fetch fails", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({ alertDocs: [alert] });

    // Simulate a Firestore error on the doc() lookups
    (db.collection as jest.Mock).mockImplementation((name: string) => {
      if (name === "alerts") {
        const mockWhere = jest.fn().mockReturnValue({
          get: jest.fn().mockResolvedValue({ docs: [alert], size: 1 }),
        });
        return { where: mockWhere };
      }
      // Both watchRequests and permitSnapshots throw
      return { doc: jest.fn().mockReturnValue({ get: jest.fn().mockRejectedValue(new Error("timeout")) }) };
    });

    const result = await handleProcessPendingAlerts(db, VALID_OPTS);

    expect(result.alertsProcessed).toBe(0);
    expect(alert._mockUpdate).not.toHaveBeenCalled();
  });

  // ── Watch validation ──────────────────────────────────────────────────────

  it("fails alert permanently when watch document does not exist", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({
      alertDocs: [alert],
      watchSnapshot: makeDocSnapshot(false),
    });

    const result = await handleProcessPendingAlerts(db, VALID_OPTS);

    expect(result.alertsFailed).toBe(1);
    expect(result.alertsProcessed).toBe(1);
    expect(result.alertsSent).toBe(0);
    expect(mockSendEmail).not.toHaveBeenCalled();
    // sendAttemptCount must NOT be incremented — no email was attempted
    expect(alert._mockUpdate).toHaveBeenCalledWith({ status: "failed" });
  });

  it.each(["unverified", "canceled", "expired"] as const)(
    "fails alert permanently when watch status is '%s'",
    async (watchStatus) => {
      const alert = makeAlertDoc("a1");
      const { db } = makeDb({
        alertDocs: [alert],
        watchSnapshot: makeDocSnapshot(true, { ...BASE_WATCH, status: watchStatus }),
      });

      const result = await handleProcessPendingAlerts(db, VALID_OPTS);

      expect(result.alertsFailed).toBe(1);
      expect(result.alertsProcessed).toBe(1);
      expect(mockSendEmail).not.toHaveBeenCalled();
      expect(alert._mockUpdate).toHaveBeenCalledWith({ status: "failed" });
    }
  );

  // ── Permit validation ─────────────────────────────────────────────────────

  it("fails alert permanently when permit document does not exist", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({
      alertDocs: [alert],
      permitSnapshot: makeDocSnapshot(false),
    });

    const result = await handleProcessPendingAlerts(db, VALID_OPTS);

    expect(result.alertsFailed).toBe(1);
    expect(result.alertsProcessed).toBe(1);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(alert._mockUpdate).toHaveBeenCalledWith({ status: "failed" });
  });

  it("fails alert permanently when permit has already expired", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({
      alertDocs: [alert],
      permitSnapshot: makeDocSnapshot(true, {
        ...BASE_PERMIT,
        endAt: "2020-01-01T00:00:00-08:00", // firmly in the past
      }),
    });

    const result = await handleProcessPendingAlerts(db, VALID_OPTS);

    expect(result.alertsFailed).toBe(1);
    expect(result.alertsProcessed).toBe(1);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(alert._mockUpdate).toHaveBeenCalledWith({ status: "failed" });
  });

  // ── Successful send ───────────────────────────────────────────────────────

  it("sends email and marks alert sent when everything is valid", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({ alertDocs: [alert] });

    const result = await handleProcessPendingAlerts(db, VALID_OPTS);

    expect(result.alertsSent).toBe(1);
    expect(result.alertsProcessed).toBe(1);
    expect(result.alertsFailed).toBe(0);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  it("writes status='sent', sentAt, providerMessageId, and sendAttemptCount to the alert", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({ alertDocs: [alert] });

    await handleProcessPendingAlerts(db, VALID_OPTS);

    const updateArg = alert._mockUpdate.mock.calls[0][0] as Record<string, unknown>;
    expect(updateArg.status).toBe("sent");
    expect(typeof updateArg.sentAt).toBe("string");
    expect(updateArg.providerMessageId).toBe("mock-resend-id");
    expect(updateArg.sendAttemptCount).toBe(1);
  });

  it("stores null for providerMessageId when Resend returns no id", async () => {
    mockSendEmail.mockResolvedValue(""); // empty string from missing Resend id
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({ alertDocs: [alert] });

    await handleProcessPendingAlerts(db, VALID_OPTS);

    const updateArg = alert._mockUpdate.mock.calls[0][0] as Record<string, unknown>;
    expect(updateArg.providerMessageId).toBeNull();
  });

  it("sends to the watch email address", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({ alertDocs: [alert] });

    await handleProcessPendingAlerts(db, VALID_OPTS);

    const [emailOpts] = mockSendEmail.mock.calls[0] as Parameters<typeof sendEmail>;
    expect(emailOpts.to).toBe(BASE_WATCH.email);
  });

  it("includes the cancel URL in both html and text bodies", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({ alertDocs: [alert] });

    await handleProcessPendingAlerts(db, VALID_OPTS);

    const [emailOpts] = mockSendEmail.mock.calls[0] as Parameters<typeof sendEmail>;
    expect(emailOpts.html).toContain("/cancel?token=");
    expect(emailOpts.text).toContain("/cancel?token=");
    expect(emailOpts.html).toContain(VALID_OPTS.baseUrl);
    expect(emailOpts.text).toContain(VALID_OPTS.baseUrl);
  });

  it("includes the full permit location (fullText) in the email body", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({ alertDocs: [alert] });

    await handleProcessPendingAlerts(db, VALID_OPTS);

    const [emailOpts] = mockSendEmail.mock.calls[0] as Parameters<typeof sendEmail>;
    expect(emailOpts.text).toContain(BASE_PERMIT.fullText!);
    expect(emailOpts.html).toContain(BASE_PERMIT.fullText!);
  });

  it("falls back to streetName fields when fullText is null", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({
      alertDocs: [alert],
      permitSnapshot: makeDocSnapshot(true, {
        ...BASE_PERMIT,
        fullText: null,
        streetName: "MAIN ST",
        crossStreetFrom: "1ST AVE",
        crossStreetTo: "2ND AVE",
      }),
    });

    await handleProcessPendingAlerts(db, VALID_OPTS);

    const [emailOpts] = mockSendEmail.mock.calls[0] as Parameters<typeof sendEmail>;
    expect(emailOpts.text).toContain("MAIN ST");
    expect(emailOpts.text).toContain("1ST AVE");
  });

  it("includes vehicleNotes in the email when the watch has them", async () => {
    const alert = makeAlertDoc("a1");
    const { db } = makeDb({
      alertDocs: [alert],
      watchSnapshot: makeDocSnapshot(true, {
        ...BASE_WATCH,
        vehicleNotes: "Blue Honda Civic, plate 1ABC234",
      }),
    });

    await handleProcessPendingAlerts(db, VALID_OPTS);

    const [emailOpts] = mockSendEmail.mock.calls[0] as Parameters<typeof sendEmail>;
    expect(emailOpts.text).toContain("Blue Honda Civic, plate 1ABC234");
    expect(emailOpts.html).toContain("Blue Honda Civic, plate 1ABC234");
  });

  // ── Retry logic ───────────────────────────────────────────────────────────

  it("leaves alert pending (not counted) when send fails with fewer than MAX_SEND_ATTEMPTS", async () => {
    mockSendEmail.mockRejectedValue(new Error("Temporary failure"));
    const alert = makeAlertDoc("a1", { sendAttemptCount: 0 });
    const { db } = makeDb({ alertDocs: [alert] });

    const result = await handleProcessPendingAlerts(db, VALID_OPTS);

    expect(result.alertsProcessed).toBe(0); // not a final disposition
    expect(result.alertsSent).toBe(0);
    expect(result.alertsFailed).toBe(0);
    expect(alert._mockUpdate).toHaveBeenCalledWith({
      sendAttemptCount: 1,
      status: "pending",
    });
  });

  it("leaves alert pending after the second failure (still within retry budget)", async () => {
    mockSendEmail.mockRejectedValue(new Error("Temporary failure"));
    const alert = makeAlertDoc("a1", { sendAttemptCount: 1 }); // 1 prior attempt
    const { db } = makeDb({ alertDocs: [alert] });

    const result = await handleProcessPendingAlerts(db, VALID_OPTS);

    expect(result.alertsProcessed).toBe(0);
    expect(alert._mockUpdate).toHaveBeenCalledWith({
      sendAttemptCount: 2,
      status: "pending",
    });
  });

  it("marks alert failed after MAX_SEND_ATTEMPTS consecutive failures", async () => {
    mockSendEmail.mockRejectedValue(new Error("Permanent failure"));
    // sendAttemptCount: 2 means this is the 3rd attempt (2 + 1 = 3 = MAX_SEND_ATTEMPTS)
    const alert = makeAlertDoc("a1", { sendAttemptCount: 2 });
    const { db } = makeDb({ alertDocs: [alert] });

    const result = await handleProcessPendingAlerts(db, VALID_OPTS);

    expect(result.alertsProcessed).toBe(1);
    expect(result.alertsFailed).toBe(1);
    expect(alert._mockUpdate).toHaveBeenCalledWith({
      sendAttemptCount: 3,
      status: "failed",
    });
  });

  // ── Multiple alerts ───────────────────────────────────────────────────────

  it("processes multiple alerts independently", async () => {
    const a1 = makeAlertDoc("a1");
    const a2 = makeAlertDoc("a2");
    const { db } = makeDb({ alertDocs: [a1, a2] });

    const result = await handleProcessPendingAlerts(db, VALID_OPTS);

    expect(result.alertsSent).toBe(2);
    expect(result.alertsProcessed).toBe(2);
    expect(mockSendEmail).toHaveBeenCalledTimes(2);
  });

  it("continues processing remaining alerts after one fails permanently", async () => {
    const a1 = makeAlertDoc("a1", { sendAttemptCount: 2 }); // at retry limit
    const a2 = makeAlertDoc("a2");

    mockSendEmail
      .mockRejectedValueOnce(new Error("Failure"))
      .mockResolvedValueOnce("mock-resend-id");

    const { db } = makeDb({ alertDocs: [a1, a2] });

    const result = await handleProcessPendingAlerts(db, VALID_OPTS);

    expect(result.alertsSent).toBe(1);
    expect(result.alertsFailed).toBe(1);
    expect(result.alertsProcessed).toBe(2);
    expect(a1._mockUpdate).toHaveBeenCalledWith({ sendAttemptCount: 3, status: "failed" });
    expect(a2._mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: "sent" })
    );
  });
});
