import { onSchedule } from "firebase-functions/v2/scheduler";
import * as admin from "firebase-admin";
import { fetchAllPermits } from "../lib/fetchDataSF";
import { normalizePermit, NormalizedPermit } from "../lib/normalizePermit";
import { logInfo, logError } from "../lib/logger";

// Leave room below the 500-op Firestore batch limit
const BATCH_SIZE = 400;

const DATASF_APP_TOKEN = process.env.DATASF_APP_TOKEN ?? "";

/**
 * Deterministic hash of mutable permit fields. Used to detect whether a
 * record has changed between ingest runs so we only re-queue active permits
 * for matching when something actually changed.
 */
export function computeContentHash(permit: NormalizedPermit): string {
  const {
    startAt,
    endAt,
    streetName,
    crossStreetFrom,
    crossStreetTo,
    isActive,
    latitude,
    longitude,
  } = permit;
  return JSON.stringify({
    startAt,
    endAt,
    streetName,
    crossStreetFrom,
    crossStreetTo,
    isActive,
    latitude,
    longitude,
  });
}

export interface UpsertSummary {
  inserted: number;
  /** Permits re-queued for matching due to a content hash change. Includes both
   *  genuine DataSF edits and natural isActive transitions (permits entering or
   *  leaving the 7-day active window). */
  requeued: number;
  skipped: number;
  failed: number;
}

/**
 * Marks permits that were present in Firestore but absent from the current
 * DataSF fetch as inactive. This handles cancelled or removed permits that
 * would otherwise stay queued and trigger false alerts.
 *
 * Only touches permits where isActive==true — already-inactive docs are left
 * alone since processPermitMatches queries isActive==true AND
 * matchingStatus=="pending", so inactive docs can never be re-matched regardless
 * of their matchingStatus.
 */
export async function tombstoneRemovedPermits(
  db: FirebaseFirestore.Firestore,
  fetchedSourceIds: Set<string>
): Promise<number> {
  let activeSnap: FirebaseFirestore.QuerySnapshot;
  try {
    activeSnap = await db
      .collection("permitSnapshots")
      .where("isActive", "==", true)
      .get();
  } catch (err) {
    logError("tombstoneRemovedPermits: failed to query active permits", {
      error: String(err),
    });
    return 0;
  }

  const toTombstone = activeSnap.docs.filter(
    (doc) => !fetchedSourceIds.has(doc.id)
  );

  if (toTombstone.length === 0) return 0;

  const now = new Date().toISOString();
  let tombstoned = 0;

  for (let i = 0; i < toTombstone.length; i += BATCH_SIZE) {
    const chunk = toTombstone.slice(i, i + BATCH_SIZE);
    const batch = db.batch();
    for (const doc of chunk) {
      batch.update(doc.ref, {
        isActive: false,
        matchingStatus: "skipped",
        lastSeenAt: now,
      });
    }
    try {
      await batch.commit();
      tombstoned += chunk.length;
    } catch (err) {
      logError("tombstoneRemovedPermits: batch commit failed", {
        batchStart: i,
        error: String(err),
      });
    }
  }

  return tombstoned;
}

/**
 * Upserts normalized permits into `permitSnapshots`.
 * - New permit: full insert, firstSeenAt = now
 * - Unchanged permit: bump lastSeenAt only, preserve matchingStatus
 * - Changed permit: full overwrite, re-queue active permits for matching
 */
export async function upsertPermits(
  db: FirebaseFirestore.Firestore,
  permits: NormalizedPermit[]
): Promise<UpsertSummary> {
  const summary: UpsertSummary = { inserted: 0, requeued: 0, skipped: 0, failed: 0 };
  const now = new Date().toISOString();

  for (let i = 0; i < permits.length; i += BATCH_SIZE) {
    const chunk = permits.slice(i, i + BATCH_SIZE);
    const refs = chunk.map((p) =>
      db.collection("permitSnapshots").doc(p.sourceId)
    );

    let existingDocs: FirebaseFirestore.DocumentSnapshot[];
    try {
      existingDocs = await db.getAll(...refs);
    } catch (err) {
      logError("Failed to read permitSnapshot batch", {
        batchStart: i,
        error: String(err),
      });
      summary.failed += chunk.length;
      continue;
    }

    const batch = db.batch();
    let chunkInserted = 0;
    let chunkRequeued = 0;
    let chunkSkipped = 0;

    for (let j = 0; j < chunk.length; j++) {
      const permit = chunk[j];
      const existing = existingDocs[j];
      const newHash = computeContentHash(permit);
      const ref = refs[j];

      if (!existing.exists) {
        batch.set(ref, {
          ...permit,
          firstSeenAt: now,
          lastSeenAt: now,
          _contentHash: newHash,
        });
        chunkInserted++;
      } else {
        const data = existing.data()!;
        if ((data._contentHash as string | undefined) === newHash) {
          batch.update(ref, { lastSeenAt: now });
          chunkSkipped++;
        } else {
          batch.set(ref, {
            ...permit,
            firstSeenAt: data.firstSeenAt,
            lastSeenAt: now,
            _contentHash: newHash,
          });
          chunkRequeued++;
        }
      }
    }

    try {
      await batch.commit();
      summary.inserted += chunkInserted;
      summary.requeued += chunkRequeued;
      summary.skipped += chunkSkipped;
    } catch (err) {
      logError("Failed to write permitSnapshot batch", {
        batchStart: i,
        error: String(err),
      });
      summary.failed += chunk.length;
    }
  }

  return summary;
}

export const pollPermits = onSchedule(
  { schedule: "0 6 * * *", timeZone: "America/Los_Angeles" },
  async () => {
    if (!admin.apps.length) {
      admin.initializeApp();
    }
    const db = admin.firestore();
    const runRef = db.collection("ingestRuns").doc();
    const startedAt = new Date().toISOString();

    await runRef.set({
      startedAt,
      completedAt: null,
      status: "running",
      fetched: 0,
      inserted: 0,
      requeued: 0,
      skipped: 0,
      failed: 0,
      tombstoned: 0,
    });

    try {
      logInfo("pollPermits started", { runId: runRef.id });
      const rawPermits = await fetchAllPermits(DATASF_APP_TOKEN);

      const normalized = rawPermits
        .map((r) => normalizePermit(r))
        .filter((p): p is NormalizedPermit => p !== null);

      logInfo("Permits normalized", {
        fetched: rawPermits.length,
        normalized: normalized.length,
      });

      const summary = await upsertPermits(db, normalized);

      const fetchedSourceIds = new Set(normalized.map((p) => p.sourceId));
      const tombstoned = await tombstoneRemovedPermits(db, fetchedSourceIds);

      await runRef.update({
        completedAt: new Date().toISOString(),
        status: "complete",
        fetched: rawPermits.length,
        ...summary,
        tombstoned,
      });

      logInfo("pollPermits complete", {
        runId: runRef.id,
        fetched: rawPermits.length,
        ...summary,
        tombstoned,
      });
    } catch (err) {
      logError("pollPermits failed", { runId: runRef.id, error: String(err) });
      await runRef.update({
        completedAt: new Date().toISOString(),
        status: "failed",
      });
      throw err;
    }
  }
);
