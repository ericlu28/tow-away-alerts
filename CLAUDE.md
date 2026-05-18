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

1. **Ingest** (`jobs/pollPermits.ts`) — fetches DataSF permit data daily, normalizes, upserts to `permitSnapshots`
2. **Matching** (`jobs/processPermitMatches.ts`) — queries `permitSnapshots` where `matchingStatus: pending`, finds nearby active watches, writes to `alerts`
3. **Notification** (`jobs/processPendingAlerts.ts`) — queries `alerts` where `status: pending`, sends emails via Resend, updates status

**Key design decisions:**

- `sourceId` is `signid-cnn` (not `signid` alone) — the same permit sign can cover multiple block faces with different CNN values
- `computeContentHash()` in `pollPermits.ts` hashes mutable permit fields to detect changes between ingest runs; only changed active permits get re-queued for matching (`matchingStatus: pending`)
- `isActive` is recomputed on every poll — permits transition automatically into the active window (7 days ahead) as time passes, which changes the hash and triggers re-queuing
- `upsertPermits(db, permits)` takes `db` as a parameter for testability; all Firestore interaction is isolated to this function
- Matching uses geohash 6-char prefix queries for spatial lookup, then haversine distance filter — see `lib/geohash.ts` for the precision/query strategy
- `evaluateMatch(permit, watch)` will be the pure function abstraction for match logic, designed so side-of-street and other refinements can be added without changing the Firestore query or alert creation code
- PST is hardcoded as `-08:00` offset (off by 1hr during PDT — acceptable for MVP)

**`testIngest`** is an HTTP function deployed to production for manual pipeline testing against fixture data (`test/fixtures/datasf-sample.json`). It is not a scheduled function and has no user-facing purpose — remove before launch.

## Firestore collections

| Collection | Written by | Read by |
|---|---|---|
| `permitSnapshots` | pollPermits | processPermitMatches |
| `watchRequests` | createWatchRequest | processPermitMatches |
| `alerts` | processPermitMatches | processPendingAlerts |
| `ingestRuns` | pollPermits | observability only |

## Environment variables

Stored in `functions/.env` (not committed). See `functions/.env.example` for required keys:
- `DATASF_APP_TOKEN` — passed as query param `app_token=` (not a header)
- `MAPBOX_TOKEN` — Phase 3 geocoding
- `RESEND_API_KEY` — Phase 5 email
- `RESEND_FROM_EMAIL`

## tsconfig note

`rootDir` is set to `src/` so compiled output lands in `lib/` directly (not `lib/src/`). Tests in `test/` are excluded from the build — ts-jest compiles them on the fly. Do not add `test` back to `include` in tsconfig.json.
