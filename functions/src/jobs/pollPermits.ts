import * as functions from "firebase-functions";
import {db} from "../lib/firebase";
import {fetchAllPermits} from "../lib/fetchDataSF";
import {normalizePermit} from "../lib/normalizePermit";
import {IngestStats, IngestRunRecord} from "../types/permit";
import {logInfo, logError, logWarn} from "../lib/logger";

export const pollPermits = functions
  .pubsub
  .schedule("0 6 * * *")
  .timeZone("America/Los_Angeles")
  .onRun(async (_context) => {
    const runTimestamp = new Date().toISOString();
    const runId = `run_${Date.now()}`;

    logInfo("Starting permit polling job", {runId});

    const stats: IngestStats = {
      fetched: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    };

    const ingestRunRef = db.collection("ingestRuns").doc(runId);

    try {
      await ingestRunRef.set({
        startedAt: runTimestamp,
        status: "running",
        recordsFetched: 0,
        recordsInserted: 0,
        recordsUpdated: 0,
        recordsSkipped: 0,
        recordsFailed: 0,
      });

      const rawRecords = await fetchAllPermits();
      stats.fetched = rawRecords.length;

      logInfo("Fetched records from DataSF", {
        runId,
        count: rawRecords.length,
      });

      const batch = db.batch();
      let batchCount = 0;
      const MAX_BATCH_SIZE = 500;

      for (const rawRecord of rawRecords) {
        try {
          const normalized = normalizePermit(rawRecord, runTimestamp);

          if (!normalized) {
            stats.skipped++;
            continue;
          }

          const docRef = db
            .collection("permitSnapshots")
            .doc(normalized.sourceId);

          const existingDoc = await docRef.get();

          if (existingDoc.exists) {
            batch.update(docRef, {
              ...normalized,
              firstSeenAt: existingDoc.data()?.firstSeenAt || runTimestamp,
            });
            stats.updated++;
          } else {
            batch.set(docRef, normalized);
            stats.inserted++;
          }

          batchCount++;

          if (batchCount >= MAX_BATCH_SIZE) {
            await batch.commit();
            logInfo("Batch committed", {runId, batchSize: batchCount});
            batchCount = 0;
          }
        } catch (error) {
          stats.failed++;
          const errorMsg = error instanceof Error ? error.message : String(error);
          stats.errors.push({
            record: rawRecord,
            error: errorMsg,
          });

          logWarn("Failed to process record", {
            runId,
            signId: rawRecord.SignID,
            error: errorMsg,
          });
        }
      }

      if (batchCount > 0) {
        await batch.commit();
        logInfo("Final batch committed", {runId, batchSize: batchCount});
      }

      const finalStatus: IngestRunRecord["status"] =
        stats.failed > 0 ? "partial" : "success";

      const ingestRecord: IngestRunRecord = {
        startedAt: runTimestamp,
        finishedAt: new Date().toISOString(),
        status: finalStatus,
        recordsFetched: stats.fetched,
        recordsInserted: stats.inserted,
        recordsUpdated: stats.updated,
        recordsSkipped: stats.skipped,
        recordsFailed: stats.failed,
        errorSummary:
          stats.errors.length > 0
            ? `${stats.failed} records failed to process`
            : undefined,
        errors: stats.errors.length > 0 ? stats.errors.slice(0, 10) : undefined,
      };

      await ingestRunRef.set(ingestRecord);

      logInfo("Permit polling job completed", {
        runId,
        status: finalStatus,
        stats: {
          fetched: stats.fetched,
          inserted: stats.inserted,
          updated: stats.updated,
          skipped: stats.skipped,
          failed: stats.failed,
        },
      });

      return {success: true, stats};
    } catch (error) {
      logError(
        "Permit polling job failed",
        error instanceof Error ? error : new Error(String(error)),
        {runId}
      );

      await ingestRunRef.set({
        startedAt: runTimestamp,
        finishedAt: new Date().toISOString(),
        status: "failed",
        recordsFetched: stats.fetched,
        recordsInserted: stats.inserted,
        recordsUpdated: stats.updated,
        recordsSkipped: stats.skipped,
        recordsFailed: stats.failed,
        errorSummary: error instanceof Error ? error.message : String(error),
      });

      throw error;
    }
  });
