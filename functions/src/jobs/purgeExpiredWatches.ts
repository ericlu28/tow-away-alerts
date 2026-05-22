import { onSchedule } from "firebase-functions/v2/scheduler";
import * as admin from "firebase-admin";
import { logInfo, logError } from "../lib/logger";

// ── Constants ────────────────────────────────────────────────────────────────

// Unverified watches that are never clicked are cleaned up after this many days
const UNVERIFIED_TTL_DAYS = 7;

// Firestore batch writes are limited to 500 operations per commit
const BATCH_SIZE = 500;

// ── Business logic (extracted for testability) ───────────────────────────────

/**
 * Two-pass cleanup:
 *   1. Mark active watches whose expiresAt has passed as "expired"
 *   2. Delete unverified watches that were never clicked within UNVERIFIED_TTL_DAYS
 *
 * Uses batched writes to stay within Firestore's 500-op-per-batch limit.
 * processPendingAlerts already skips non-active watches, so expiring a watch
 * here naturally suppresses any pending alerts without extra work.
 */
export async function handlePurgeExpiredWatches(
  db: FirebaseFirestore.Firestore,
  batchSize = BATCH_SIZE
): Promise<{ expired: number; deleted: number }> {
  const now = new Date();
  const nowIso = now.toISOString();
  const staleCutoff = new Date(
    now.getTime() - UNVERIFIED_TTL_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();

  // Run both queries in parallel — they touch disjoint status values
  const [expiredSnap, unverifiedSnap] = await Promise.all([
    db
      .collection("watchRequests")
      .where("status", "==", "active")
      .where("expiresAt", "<=", nowIso)
      .get(),
    db
      .collection("watchRequests")
      .where("status", "==", "unverified")
      .where("createdAt", "<=", staleCutoff)
      .get(),
  ]);

  let expired = 0;
  let deleted = 0;

  // ── Pass 1: active → expired ──────────────────────────────────────────────

  for (let i = 0; i < expiredSnap.docs.length; i += batchSize) {
    const chunk = expiredSnap.docs.slice(i, i + batchSize);
    const batch = db.batch();
    for (const doc of chunk) {
      batch.update(doc.ref, { status: "expired", updatedAt: nowIso });
    }
    await batch.commit();
    expired += chunk.length;
  }

  // ── Pass 2: delete stale unverified ──────────────────────────────────────

  for (let i = 0; i < unverifiedSnap.docs.length; i += batchSize) {
    const chunk = unverifiedSnap.docs.slice(i, i + batchSize);
    const batch = db.batch();
    for (const doc of chunk) {
      batch.delete(doc.ref);
    }
    await batch.commit();
    deleted += chunk.length;
  }

  logInfo("purgeExpiredWatches complete", { expired, deleted });
  return { expired, deleted };
}

// ── Cloud Function export ────────────────────────────────────────────────────

export const purgeExpiredWatches = onSchedule(
  {
    // 2:00 AM Pacific daily. With timeZone set, Cloud Scheduler interprets
    // the cron in local time, so this always fires at 2 AM PT/PDT.
    schedule: "0 2 * * *",
    timeZone: "America/Los_Angeles",
  },
  async () => {
    if (!admin.apps.length) {
      admin.initializeApp();
    }
    try {
      await handlePurgeExpiredWatches(admin.firestore());
    } catch (err) {
      logError("Unexpected error in purgeExpiredWatches", { error: String(err) });
      throw err; // Surface to Cloud Functions so the run is marked failed
    }
  }
);
