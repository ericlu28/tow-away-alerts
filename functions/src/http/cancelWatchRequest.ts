import { onRequest } from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import { verifyCancelToken } from "../lib/verificationToken";
import { logInfo, logError, logWarn } from "../lib/logger";
import type { WatchRequest } from "../types/watchRequest";

// ── Env vars (read at module load, not inside the handler) ──────────────────

const WATCH_VERIFICATION_SECRET = process.env.WATCH_VERIFICATION_SECRET ?? "";

// ── Business logic (extracted for testability) ───────────────────────────────

/**
 * Validates the signed cancel token, looks up the watch request, and
 * transitions it to "canceled". Returns 200 when the watch is already canceled
 * so that double-clicking the cancel link doesn't confuse the user.
 *
 * Both "active" and "unverified" watches can be canceled — a user who changes
 * their mind before verifying should still be able to suppress future emails.
 */
export async function handleCancelWatchRequest(
  db: FirebaseFirestore.Firestore,
  token: string | undefined,
  secret: string
): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  // ── Configuration guard ───────────────────────────────────────────────────

  if (!secret) {
    logError("cancelWatchRequest: WATCH_VERIFICATION_SECRET is not set");
    return { statusCode: 500, body: { error: "Service is not properly configured" } };
  }

  // ── Token validation ──────────────────────────────────────────────────────

  if (!token) {
    return { statusCode: 400, body: { error: "Missing cancellation token" } };
  }

  const payload = verifyCancelToken(token, secret);
  if (!payload) {
    return { statusCode: 400, body: { error: "Invalid or expired cancellation link" } };
  }

  const { watchRequestId } = payload;

  // ── Fetch the watch request ───────────────────────────────────────────────

  const docRef = db.collection("watchRequests").doc(watchRequestId);
  let docSnap: FirebaseFirestore.DocumentSnapshot;

  try {
    docSnap = await docRef.get();
  } catch (err) {
    logError("cancelWatchRequest: Firestore get failed", {
      watchRequestId,
      error: String(err),
    });
    return { statusCode: 500, body: { error: "Cancellation failed. Please try again." } };
  }

  if (!docSnap.exists) {
    logWarn("cancelWatchRequest: watch request not found", { watchRequestId });
    return { statusCode: 404, body: { error: "Watch request not found" } };
  }

  const { status } = docSnap.data() as WatchRequest;

  // ── Status checks ─────────────────────────────────────────────────────────

  if (status === "canceled") {
    logInfo("cancelWatchRequest: already canceled", { watchRequestId });
    return { statusCode: 200, body: { message: "Your alert has already been canceled" } };
  }

  if (status === "expired") {
    logWarn("cancelWatchRequest: watch already expired", { watchRequestId });
    return { statusCode: 400, body: { error: "This watch request has already expired" } };
  }

  // status is "active" or "unverified" — both are cancelable

  // ── Cancel ────────────────────────────────────────────────────────────────

  const now = new Date().toISOString();

  try {
    await docRef.update({ status: "canceled", updatedAt: now });
  } catch (err) {
    logError("cancelWatchRequest: Firestore update failed", {
      watchRequestId,
      error: String(err),
    });
    return { statusCode: 500, body: { error: "Cancellation failed. Please try again." } };
  }

  logInfo("Watch request canceled", { watchRequestId });
  return { statusCode: 200, body: { message: "Your alert has been canceled" } };
}

// ── Cloud Function export ────────────────────────────────────────────────────

export const cancelWatchRequest = onRequest({ cors: true }, async (req, res) => {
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
    const result = await handleCancelWatchRequest(
      admin.firestore(),
      token,
      WATCH_VERIFICATION_SECRET
    );
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    logError("Unexpected error in cancelWatchRequest", { error: String(err) });
    res.status(500).json({ error: "An unexpected error occurred. Please try again." });
  }
});
