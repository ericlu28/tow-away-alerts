import { onRequest } from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import { verifyVerificationToken } from "../lib/verificationToken";
import { logInfo, logError, logWarn } from "../lib/logger";
import type { WatchRequest } from "../types/watchRequest";

// ── Env vars (read at module load, not inside the handler) ──────────────────

const WATCH_VERIFICATION_SECRET = process.env.WATCH_VERIFICATION_SECRET ?? "";

// ── Constants ────────────────────────────────────────────────────────────────

/** How long an active watch stays alive after email verification. */
const WATCH_ACTIVE_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// ── Business logic (extracted for testability) ───────────────────────────────

/**
 * Validates the signed verification token, looks up the watch request, and
 * transitions it from "unverified" to "active". Returns 200 when the watch is
 * already active so that double-clicking the verification link doesn't confuse
 * the user.
 */
export async function handleVerifyWatchRequest(
  db: FirebaseFirestore.Firestore,
  token: string | undefined,
  secret: string
): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  // ── Configuration guard ───────────────────────────────────────────────────

  if (!secret) {
    logError("verifyWatchRequest: WATCH_VERIFICATION_SECRET is not set");
    return { statusCode: 500, body: { error: "Service is not properly configured" } };
  }

  // ── Token validation ──────────────────────────────────────────────────────

  if (!token) {
    return { statusCode: 400, body: { error: "Missing verification token" } };
  }

  const payload = verifyVerificationToken(token, secret);
  if (!payload) {
    return { statusCode: 400, body: { error: "Invalid or expired verification link" } };
  }

  // payload.expiresAt is the token's 48-hour link expiry (already checked by
  // verifyVerificationToken). The watch's own expiresAt is set below to 30 days
  // from the time of verification — a separate, longer-lived window.
  const { watchRequestId } = payload;

  // ── Fetch the watch request ───────────────────────────────────────────────

  const docRef = db.collection("watchRequests").doc(watchRequestId);
  let docSnap: FirebaseFirestore.DocumentSnapshot;

  try {
    docSnap = await docRef.get();
  } catch (err) {
    logError("verifyWatchRequest: Firestore get failed", {
      watchRequestId,
      error: String(err),
    });
    return { statusCode: 500, body: { error: "Verification failed. Please try again." } };
  }

  if (!docSnap.exists) {
    logWarn("verifyWatchRequest: watch request not found", { watchRequestId });
    return { statusCode: 404, body: { error: "Watch request not found" } };
  }

  const { status } = docSnap.data() as WatchRequest;

  // ── Status checks ─────────────────────────────────────────────────────────

  if (status === "active") {
    // Already verified — return 200 so a second link click looks like success
    logInfo("verifyWatchRequest: already active", { watchRequestId });
    return { statusCode: 200, body: { message: "Your alert is already active" } };
  }

  if (status !== "unverified") {
    logWarn("verifyWatchRequest: watch not verifiable", { watchRequestId, status });
    return {
      statusCode: 400,
      body: { error: "This watch request can no longer be verified" },
    };
  }

  // ── Activate ──────────────────────────────────────────────────────────────

  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + WATCH_ACTIVE_DURATION_MS).toISOString();

  try {
    await docRef.update({
      status: "active",
      emailVerifiedAt: now,
      expiresAt,
      updatedAt: now,
    });
  } catch (err) {
    logError("verifyWatchRequest: Firestore update failed", {
      watchRequestId,
      error: String(err),
    });
    return { statusCode: 500, body: { error: "Verification failed. Please try again." } };
  }

  logInfo("Watch request verified", { watchRequestId });
  return { statusCode: 200, body: { message: "Your alert is now active" } };
}

// ── Cloud Function export ────────────────────────────────────────────────────

export const verifyWatchRequest = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "GET") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  if (!admin.apps.length) {
    admin.initializeApp();
  }

  try {
    const token =
      typeof req.query.token === "string" ? req.query.token : undefined;
    const result = await handleVerifyWatchRequest(
      admin.firestore(),
      token,
      WATCH_VERIFICATION_SECRET
    );
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    logError("Unexpected error in verifyWatchRequest", { error: String(err) });
    res.status(500).json({ error: "An unexpected error occurred. Please try again." });
  }
});
