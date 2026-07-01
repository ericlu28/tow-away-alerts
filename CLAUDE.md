# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

All commands run from `functions/`:

```bash
npm run build          # compile TypeScript → lib/
npm test               # run all tests (ts-jest, no build required)
npm test -- --testPathPattern=normalizePermit  # run a single test file
firebase deploy --only functions:<name>        # deploy one function
```

After any change to `src/`, delete `lib/` and rebuild clean before deploying:
```bash
rm -rf lib && npm run build
```

The `lib/` directory has been known to serve stale compiled output if incremental compilation caches an old result.

## Architecture

Single Firebase project (`tow-away-alerts`, us-central1). No staging environment. All backend logic lives in `functions/`.

**Pipeline stages** — each writes to Firestore, the next reads from it:

1. **Ingest** (`jobs/pollPermits.ts`) — fetches DataSF permit data daily at 6:00 AM PT, normalizes, upserts to `permitSnapshots`
2. **Watch management** (`http/createWatchRequest.ts`, `http/verifyWatchRequest.ts`, `http/cancelWatchRequest.ts`, `jobs/purgeExpiredWatches.ts`) — HTTP endpoints for users to create, verify, and cancel watches; scheduled cleanup at 2:00 AM PT
3. **Matching** (`jobs/processPermitMatches.ts`) — runs at 7:05 AM PT, queries `permitSnapshots` where `matchingStatus: pending`, finds nearby active watches via geohash + haversine, writes to `alerts`
4. **Notification** (`jobs/processPendingAlerts.ts`) — runs at 7:30 AM PT, queries `alerts` where `status: pending`, sends emails via Resend, updates alert status

**Key design decisions:**

- `sourceId` is `signid-cnn` (not `signid` alone) — the same permit sign can cover multiple block faces with different CNN values
- `computeContentHash()` in `pollPermits.ts` hashes mutable permit fields to detect changes between ingest runs; only changed active permits get re-queued for matching (`matchingStatus: pending`)
- `isActive` is recomputed on every poll — permits transition automatically into the active window (7 days ahead) as time passes, which changes the hash and triggers re-queuing
- `upsertPermits(db, permits)` takes `db` as a parameter for testability; all Firestore interaction is isolated to this function
- Matching uses geohash 6-char prefix queries for spatial lookup, then haversine distance filter — see `lib/geohash.ts` for the precision/query strategy
- `evaluateMatch(permit, watch)` is the pure function abstraction for match logic, designed so side-of-street and other refinements can be added without touching the Firestore query or alert creation code
- Alert document ID is `{watchRequestId}_{permitSnapshotId}` — natural deduplication; re-processing a permit overwrites existing alerts with identical data, which is safe
- Matching is **permit-driven, not watch-driven**: a newly-created watch is intentionally NOT backfilled against permits that are already `matchingStatus: complete`. This is deliberate, not a gap. The product covers the "parked, left, then a sign went up" case — the watch already exists when the new permit is ingested, so the permit-driven run matches it. A permit that is already `complete` when a watch is created was already in the data (and its physical sign posted 72h before enforcement) before the user started watching, so there is nothing new to alert. Do not add a backfill without revisiting this rationale
- `AlertStatus` has no `"sending"` state — alerts transition directly `pending → sent` or `pending → failed`; `sendAttemptCount` is only incremented on actual Resend calls, not on watch/permit validation failures
- `processPendingAlerts` retries up to `MAX_SEND_ATTEMPTS=3` on Resend failures; alerts with missing/inactive watches are permanently failed immediately without consuming retry budget
- `sendEmail` returns the Resend message ID (empty string if absent), stored as `providerMessageId` on the alert; `sentAt` is captured at send time, not loop start
- Verification tokens (`lib/verificationToken.ts`) use HMAC-SHA256 with 48h TTL; cancel tokens reuse `WATCH_VERIFICATION_SECRET` but with a `cancel|` payload prefix to prevent cross-use; cancel TTL is 32 days to outlast the 30-day watch
- `purgeExpiredWatches` runs two passes: mark active watches with past `expiresAt` as `expired`, then delete unverified watches older than 7 days
- PST is hardcoded as `-08:00` offset (off by 1hr during PDT — acceptable for MVP)

## Firestore collections

| Collection | Written by | Read by |
|---|---|---|
| `permitSnapshots` | pollPermits | processPermitMatches |
| `watchRequests` | createWatchRequest | processPermitMatches, processPendingAlerts |
| `alerts` | processPermitMatches | processPendingAlerts |
| `ingestRuns` | pollPermits | observability only |

## Environment variables

Stored in `functions/.env` (not committed). See `README.md` for the full list and how to obtain each value. Note: `DATASF_APP_TOKEN` is passed as a query param (`app_token=`), not a header.

## tsconfig note

`rootDir` is set to `src/` so compiled output lands in `lib/` directly (not `lib/src/`). Tests in `test/` are excluded from the build — ts-jest compiles them on the fly. Do not add `test` back to `include` in tsconfig.json.
