import { onSchedule } from "firebase-functions/v2/scheduler";
import * as admin from "firebase-admin";
import { haversineDistance } from "../lib/distance";
import { QUERY_PREFIX_LENGTH } from "../lib/geohash";
import { logInfo, logError, logWarn } from "../lib/logger";
import type { PermitSnapshot } from "../types/permit";
import type { WatchRequest } from "../types/watchRequest";
import type { Alert, MatchConfidence } from "../types/alert";

// ── Constants ────────────────────────────────────────────────────────────────

// Firestore hard limit is 500 writes per batch
const ALERT_BATCH_LIMIT = 500;

// ── Types ────────────────────────────────────────────────────────────────────

export interface MatchResult {
  distanceMeters: number;
  confidence: MatchConfidence;
  reason: string;
}

// ── Pure match logic ─────────────────────────────────────────────────────────

/**
 * Evaluates whether a permit affects a watched address.
 *
 * Returns a MatchResult if the permit is within the watch's radius, null
 * otherwise. Keeping this as a pure function makes it easy to add refinements
 * (side-of-street, street name filtering, etc.) without touching the Firestore
 * query or alert-creation code.
 *
 * Confidence:
 *   "high"   — permit is within the inner half of the watch radius
 *   "medium" — permit is within the outer half
 */
export function evaluateMatch(
  permit: PermitSnapshot,
  watch: WatchRequest
): MatchResult | null {
  // Use == null to guard against both null and undefined (Firestore omits fields
  // for documents written before a field was added to the schema).
  if (permit.latitude == null || permit.longitude == null) {
    return null;
  }

  const distanceMeters = haversineDistance(
    permit.latitude,
    permit.longitude,
    watch.latitude,
    watch.longitude
  );

  if (distanceMeters > watch.radiusMeters) {
    return null;
  }

  const confidence: MatchConfidence =
    distanceMeters <= watch.radiusMeters / 2 ? "high" : "medium";

  return {
    distanceMeters,
    confidence,
    reason: `Tow-away permit ${Math.round(distanceMeters)}m from your watched address`,
  };
}

// ── Business logic (extracted for testability) ───────────────────────────────

export interface ProcessMatchesSummary {
  permitsProcessed: number;
  permitsSkipped: number;
  alertsCreated: number;
}

/**
 * Processes all pending active permits:
 *   1. Fetches permits where matchingStatus=="pending" and isActive==true
 *   2. For each permit, queries active watches in the geohash neighborhood
 *   3. Filters candidates by haversine distance and writes alert documents
 *   4. Marks each permit "complete" (or "skipped") after its alerts are written
 *
 * Alert IDs are "{watchRequestId}_{permitSnapshotId}" — natural deduplication.
 * If a permit is re-queued by pollPermits (because its content hash changed),
 * existing alerts are overwritten. This is intentional: a content change means
 * the permit's dates or location changed, and re-alerting is correct. The only
 * edge case is a crash after alert batches commit but before the permit status
 * update — in that case alerts are re-written with identical data on the next
 * run, which is safe.
 */
export async function handleProcessPermitMatches(
  db: FirebaseFirestore.Firestore
): Promise<ProcessMatchesSummary> {
  const summary: ProcessMatchesSummary = {
    permitsProcessed: 0,
    permitsSkipped: 0,
    alertsCreated: 0,
  };

  const now = new Date().toISOString();

  // ── Fetch pending permits ─────────────────────────────────────────────────

  // Matching is permit-driven: we only look at permits that are newly pending
  // (freshly ingested or content-changed). Watches created after a permit went
  // "complete" are intentionally NOT backfilled against it — see the matching
  // rationale in CLAUDE.md ("parked, left, then a sign went up").
  let pendingSnap: FirebaseFirestore.QuerySnapshot;
  try {
    pendingSnap = await db
      .collection("permitSnapshots")
      .where("matchingStatus", "==", "pending")
      .where("isActive", "==", true)
      .get();
  } catch (err) {
    logError("processPermitMatches: failed to fetch pending permits", {
      error: String(err),
    });
    throw err;
  }

  logInfo("processPermitMatches: permits to process", {
    count: pendingSnap.size,
  });

  // ── Process each permit ───────────────────────────────────────────────────

  for (const permitDoc of pendingSnap.docs) {
    const permit = permitDoc.data() as PermitSnapshot;

    // Guard against permits that expired between the last poll and now.
    // pollPermits recomputes isActive daily, but short-duration permits can
    // fall outside their enforcement window before this job runs.
    if (permit.endAt && new Date(permit.endAt) < new Date()) {
      logWarn("processPermitMatches: permit has expired since last poll, skipping", {
        permitId: permitDoc.id,
        endAt: permit.endAt,
      });
      try {
        await permitDoc.ref.update({ matchingStatus: "skipped" });
      } catch (err) {
        logError("processPermitMatches: failed to skip expired permit", {
          permitId: permitDoc.id,
          error: String(err),
        });
      }
      summary.permitsSkipped++;
      continue;
    }

    // Skip permits that couldn't be geocoded — no spatial matching possible.
    // == null catches both null and undefined.
    if (!permit.geohash || permit.latitude == null || permit.longitude == null) {
      logWarn("processPermitMatches: permit has no coordinates, skipping", {
        permitId: permitDoc.id,
      });
      try {
        await permitDoc.ref.update({ matchingStatus: "skipped" });
      } catch (err) {
        logError("processPermitMatches: failed to skip permit", {
          permitId: permitDoc.id,
          error: String(err),
        });
      }
      summary.permitsSkipped++;
      continue;
    }

    // ── Find nearby active watches ──────────────────────────────────────────

    const prefix = permit.geohash.slice(0, QUERY_PREFIX_LENGTH);

    let watchSnap: FirebaseFirestore.QuerySnapshot;
    try {
      watchSnap = await db
        .collection("watchRequests")
        .where("status", "==", "active")
        .where("geohash", ">=", prefix)
        // "~" (0x7E) is above all base32 geohash characters (highest is "z" = 0x7A),
        // making it a safe upper-bound sentinel for prefix range queries.
        .where("geohash", "<", prefix + "~")
        .get();
    } catch (err) {
      logError("processPermitMatches: failed to query watches", {
        permitId: permitDoc.id,
        error: String(err),
      });
      // Leave permit as "pending" so it retries on the next run
      continue;
    }

    // ── Evaluate matches ────────────────────────────────────────────────────

    const matches: Array<{
      alertRef: FirebaseFirestore.DocumentReference;
      alertData: Alert;
    }> = [];

    for (const watchDoc of watchSnap.docs) {
      const watch = watchDoc.data() as WatchRequest;
      const result = evaluateMatch(permit, watch);
      if (!result) continue;

      matches.push({
        alertRef: db.collection("alerts").doc(`${watchDoc.id}_${permitDoc.id}`),
        alertData: {
          watchRequestId: watchDoc.id,
          permitSnapshotId: permitDoc.id,
          matchConfidence: result.confidence,
          reason: result.reason,
          status: "pending",
          createdAt: now,
          sendAttemptCount: 0,
          sentAt: null,
          providerMessageId: null,
          deliveryStatus: null,
        },
      });
    }

    // ── Write alerts in batches, then mark permit complete ──────────────────
    //
    // Alerts and the permit status update are written separately rather than
    // in one batch so that a large match set (>500 watches) can be chunked.
    // If any batch fails, the permit stays "pending" for retry on the next run.
    //
    // Re-alert behavior: alert IDs are "{watchRequestId}_{permitSnapshotId}".
    // If a permit's content changes (pollPermits resets matchingStatus to
    // "pending"), this set() call overwrites any existing alert for the same
    // watch+permit pair, resetting it to status:"pending". This means a user
    // can receive a second email if DataSF edits an active permit. For genuine
    // changes (enforcement time shifts) that re-alert is intentional. For minor
    // edits (cross-street typos) it produces a spurious duplicate. Accepted
    // for MVP given the low frequency of mid-flight DataSF edits.

    try {
      for (let i = 0; i < matches.length; i += ALERT_BATCH_LIMIT) {
        const chunk = matches.slice(i, i + ALERT_BATCH_LIMIT);
        const alertBatch = db.batch();
        for (const { alertRef, alertData } of chunk) {
          alertBatch.set(alertRef, alertData);
        }
        await alertBatch.commit();
      }

      await permitDoc.ref.update({ matchingStatus: "complete" });

      summary.permitsProcessed++;
      summary.alertsCreated += matches.length;

      if (matches.length > 0) {
        logInfo("processPermitMatches: permit matched", {
          permitId: permitDoc.id,
          alertCount: matches.length,
        });
      }
    } catch (err) {
      logError("processPermitMatches: failed to write alerts or complete permit", {
        permitId: permitDoc.id,
        error: String(err),
      });
      // Permit stays "pending" and will be retried on the next run
    }
  }

  logInfo("processPermitMatches complete", { ...summary });
  return summary;
}

// ── Cloud Function export ────────────────────────────────────────────────────

export const processPermitMatches = onSchedule(
  {
    // 7:05 AM Pacific daily — after pollPermits (6:00 AM) has had time to complete.
    schedule: "5 7 * * *",
    timeZone: "America/Los_Angeles",
  },
  async () => {
    if (!admin.apps.length) {
      admin.initializeApp();
    }
    try {
      await handleProcessPermitMatches(admin.firestore());
    } catch (err) {
      logError("Unexpected error in processPermitMatches", { error: String(err) });
      throw err;
    }
  }
);
