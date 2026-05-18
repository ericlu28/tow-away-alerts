import { onRequest } from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import { normalizePermit, NormalizedPermit } from "../lib/normalizePermit";
import { upsertPermits } from "../jobs/pollPermits";
import { logInfo } from "../lib/logger";
import { RawPermit } from "../types/permit";
import fixtures from "../../test/fixtures/datasf-sample.json";

// Local-emulator-only endpoint. Never export from index.ts for production.
export const testIngest = onRequest({ invoker: "public" }, async (_req, res) => {
  if (!admin.apps.length) {
    admin.initializeApp();
  }
  const db = admin.firestore();

  const rawPermits = fixtures as RawPermit[];
  const normalized = rawPermits
    .map((r) => normalizePermit(r))
    .filter((p): p is NormalizedPermit => p !== null);

  const summary = await upsertPermits(db, normalized);

  logInfo("testIngest complete", {
    fetched: rawPermits.length,
    normalized: normalized.length,
    ...summary,
  });

  res.json({
    success: true,
    recordsFetched: rawPermits.length,
    recordsNormalized: normalized.length,
    ...summary,
  });
});
