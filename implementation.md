## Tow-Away Alerts Implementation Guide

### Purpose
Translates [plan.md](./plan.md) into a concrete execution sequence with current status.

Use `plan.md` for product scope and architecture decisions.
Use this file for implementation order, concrete tasks, and milestone checkpoints.

**Status key**: ✅ complete · 🔄 in progress · ⬜ not started

---

## Provider decisions (locked)

| Decision | Choice |
|---|---|
| Backend | Firebase Functions + Firestore |
| Permit source | DataSF `sftu-nd43` |
| Geocoding | Mapbox Geocoding API |
| Email | Resend |
| Match radius | 100 m default (~one SF city block) |
| Watch TTL | 30 days from creation |
| Verification token expiry | 48 hours |
| Geospatial query | Geohash 6-char prefix → haversine distance filter |

---

## Working rules

1. Build backend first. Prove the pipeline end to end before any frontend.
2. Keep each layer independently testable: watch-management, ingest, matching, notification.
3. Do not combine all logic into one function or one deploy step.
4. Each Firestore collection is a durable handoff between layers. Ingest writes. Matcher reads. Notification reads. Nothing skips a stage.

### Definition of done for MVP
- A user can create a watch with an address and email.
- The watch can be verified by email link within 48 hours.
- The system ingests DataSF permit data on a daily schedule.
- New or changed permits are matched asynchronously against active watches within 100 m.
- Matching creates alert records without duplicates.
- Pending alerts are emailed to verified users only.
- Unverified watches expire after 7 days. Active watches expire after 30 days.

---

## Phase 0: Project setup and decisions ✅

All platform decisions are locked. See the Provider decisions table above.

**Output**: No unresolved blocking decisions.

---

## Phase 1: Firebase foundation ⬜

**Goal:** Set up the Firebase base needed for all backend layers.

**Steps:**

1. Create the Firebase project `tow-away-alerts` (already exists)
2. Enable Firestore and Cloud Functions in the Firebase console
3. Install Firebase CLI if needed: `npm install -g firebase-tools` && `firebase login`
4. Create `firebase.json` with Functions + Firestore + Emulator config
5. Create `.firebaserc` pointing to `tow-away-alerts` as the default project
6. Initialize `functions/` with TypeScript
7. Add ESLint and Prettier configs
8. Create the module structure under `functions/src/`:
   - `jobs/` — scheduled functions
   - `http/` — HTTP/callable endpoints
   - `lib/` — shared logic
   - `types/` — shared TypeScript types
9. Add a structured logger utility (`functions/src/lib/logger.ts`)
10. Add shared TypeScript types for: raw DataSF records, normalized permits, watch requests, alert candidates
11. Configure the Firebase Emulator Suite for local Functions + Firestore
12. Store secret names in `functions/.env.example`:
    - `DATASF_APP_TOKEN`
    - `MAPBOX_TOKEN`
    - `RESEND_API_KEY`
    - `RESEND_FROM_EMAIL`
13. Add Firestore security rules (`firestore.rules`): backend-owned collections not directly writable by clients
14. Add `firestore.indexes.json` with initial index definitions

**Exit criteria:**
- `npm run build` in `functions/` compiles without errors
- Emulators start with `firebase emulators:start --only functions,firestore`

---

## Phase 2: Daily permit polling job ⬜

**Goal:** Automatically fetch and normalize DataSF permit data every day.

**Steps:**

1. Add the DataSF API client (`functions/src/lib/fetchDataSF.ts`)
   - Endpoint: `https://data.sfgov.org/resource/sftu-nd43.json`
   - Pagination: 1000 records per page, loop until empty page
   - Retry: 3 attempts with exponential backoff on network errors
   - Pass `X-App-Token` header from `DATASF_APP_TOKEN`

2. Add shared raw permit type (`functions/src/types/permit.ts`)
   - Map the lowercase DataSF field names: `signid`, `startdate`, `enddate`, `latitude`, `longitude`, `location_2`, etc.
   - Include metadata fields: `:id`, `:version`

3. Add the permit normalizer (`functions/src/lib/normalizePermit.ts`)
   - Parse `startdate`/`enddate` + `starttime`/`endtime` into ISO timestamps (America/Los_Angeles)
   - Fall back to `location_2` nested object if top-level `latitude`/`longitude` are absent
   - Compute `isActive`: true if permit overlaps the next 7 days
   - Set `matchingStatus: 'pending'` for new or materially changed active permits

4. Add a pure TypeScript geohash utility (`functions/src/lib/geohash.ts`)
   - 7-character precision (~150 m)
   - No external dependencies

5. Implement the `pollPermits` scheduled function (`functions/src/jobs/pollPermits.ts`)
   - Schedule: `every day 06:00` (America/Los_Angeles)
   - Fetch all pages, normalize each record
   - Upsert to `permitSnapshots` keyed by `signid` — do not create duplicates on re-run
   - Detect new vs changed vs unchanged vs expired: compare hash of mutable fields
   - Mark new/changed active permits `matchingStatus: pending`
   - Write run summary to `ingestRuns` (fetched, inserted, updated, skipped, failed counts)

6. Add a `testIngest` HTTP endpoint (`functions/src/http/testIngest.ts`)
   - Triggers the same normalization + upsert logic against local fixture data
   - Used only in the local emulator — not exported to production

7. Add fixture data (`functions/test/fixtures/datasf-sample.json`)
   - 3 realistic permit records with varied statuses for repeatable local testing

8. Export functions in `functions/src/index.ts`

**Exit criteria:**
- `testIngest` curl returns `{ success: true, recordsFetched: 3 }` against fixture data
- Re-running produces `recordsInserted: 0, recordsUpdated: 3` (idempotent)
- `permitSnapshots` and `ingestRuns` documents visible in Emulator UI at `http://localhost:4000`

**To verify locally:**
```bash
firebase emulators:start --only functions,firestore
curl http://localhost:5001/<project-id>/us-central1/testIngest
```

---

## Phase 3: Watch-management layer ⬜

**Goal:** Users can create, verify, and cancel watches. Watches must exist before matching can be tested.

**Steps:**

1. Add Mapbox Geocoding API client
   - File: `functions/src/lib/geocode.ts`
   - Accept a raw address string, return `{ lat, lng, normalizedAddress }` or throw
   - Cache results: if the same `normalizedAddress` already exists in Firestore, reuse the coordinates
   - Store the Mapbox API key in Firebase Secret Manager as `MAPBOX_TOKEN`

2. Add address input validation
   - Reject empty or non-SF addresses (Mapbox can filter by bounding box for SF)
   - Accept both "123 Main St" and "123 Main St, San Francisco, CA" formats

3. Implement `createWatchRequest` HTTP endpoint
   - File: `functions/src/http/createWatchRequest.ts`
   - Inputs: `{ address: string, email: string, vehicleNotes?: string }`
   - Validate email format and address
   - Geocode address via Mapbox
   - Compute geohash (use existing `geohash.ts`)
   - Generate signed verification token (HMAC-SHA256, expires 48 hours)
   - Write to `watchRequests` with `status: unverified`
   - Send verification email via Resend
   - Return `{ watchRequestId, message: "Check your email to verify" }`

4. Add Resend email client
   - File: `functions/src/lib/sendEmail.ts`
   - Store Resend API key in Firebase Secret Manager as `RESEND_API_KEY`
   - Store sender address as `RESEND_FROM_EMAIL`
   - Wrap `resend.emails.send(...)` with error logging and retry on 5xx

5. Implement `verifyWatchRequest` HTTP endpoint
   - File: `functions/src/http/verifyWatchRequest.ts`
   - Input: `{ token: string }` (from query param in email link)
   - Validate token signature and expiry
   - Update `watchRequests` status to `active`
   - Set `emailVerifiedAt` and `expiresAt` (now + 30 days)
   - Return verification success page or JSON

6. Implement `cancelWatchRequest` HTTP endpoint
   - File: `functions/src/http/cancelWatchRequest.ts`
   - Input: `{ token: string }` (from manage link in alert emails)
   - Validate token, update status to `canceled`
   - Suppress any pending alerts for this watch

7. Add a purge job for expired unverified watches
   - File: `functions/src/jobs/purgeExpiredWatches.ts`
   - Scheduled daily
   - Delete `watchRequests` where `status: unverified` and `createdAt < 7 days ago`
   - Set `status: expired` for `active` watches where `expiresAt < now`

8. Add Firestore index for `watchRequests` queries:
   - `status == active, geohash >= prefix, geohash <= prefix + ""`

**Exit criteria:**
- A watch can be created, verified by email, and canceled end to end
- Unverified watches expire after 7 days
- Active watches expire after 30 days
- Only verified watches can receive alerts

---

## Phase 4: Matching layer ⬜

**Goal:** Evaluate permits flagged for matching against nearby active watches. Produce alert candidates.

**Steps:**

1. Implement `processPermitMatches` scheduled/triggered function
   - File: `functions/src/jobs/processPermitMatches.ts`
   - Query `permitSnapshots` where `matchingStatus: pending`
   - Process in batches to avoid timeouts

2. Implement geohash-based watch lookup
   - File: `functions/src/lib/matchPermitToWatch.ts`
   - Compute 6-character geohash prefix from the permit's `geohash`
   - Query `watchRequests` where `status: active` and `geohash` starts with this prefix
   - Filter the results by haversine distance ≤ watch's `radiusMeters` (default 100 m)

3. Implement haversine distance helper
   - File: `functions/src/lib/distance.ts`
   - Pure function: `distanceMeters(lat1, lng1, lat2, lng2): number`

4. Implement match confidence scoring
   - Same street name + block range overlaps → `high`
   - Within radius but different street → `medium`
   - Within radius, ambiguous → `low` (no alert in MVP, log only)
   - MVP: alert on `high` and `medium` confidence only

5. Implement deduplication
   - Alert document ID: `${watchRequestId}_${permitSnapshotId}`
   - Check if alert already exists before creating
   - Re-alert only if `startAt` or `endAt` changed by > 2 hours

6. Write alert candidate records
   - Collection: `alerts`
   - Fields: `watchRequestId`, `permitSnapshotId`, `matchConfidence`, `status: pending`, `createdAt`

7. Update `permitSnapshots.matchingStatus` to `complete` after processing

8. Add retry-safe behavior (function can be re-run on the same permits without duplicate alerts)

**Exit criteria:**
- Changed permits generate alert candidates without duplicates
- Matching runs independently of ingest
- Permit matching status updated to `complete` after processing

---

## Phase 5: Notification layer ⬜

**Goal:** Deliver pending alert candidates as real emails.

**Steps:**

1. Implement `processPendingAlerts` scheduled function
   - File: `functions/src/jobs/processPendingAlerts.ts`
   - Query `alerts` where `status: pending`
   - Process in batches

2. Skip alerts where watch status is not `active` (canceled or expired)

3. Build alert email template
   - Subject: `⚠️ Tow-risk alert: [address]`
   - Body:
     - Watched address
     - Permit details: location, date/time window, company/reason
     - Confidence label: "Likely affects your block" or "May affect nearby parking"
     - Link to cancel watch (signed cancel token)
   - Use Resend's React email or plain HTML template

4. Send via Resend, capture `providerMessageId`

5. Update `alerts` document:
   - On success: `status: sent`, `sentAt: now`, `providerMessageId`
   - On transient failure: increment `sendAttemptCount`, retry up to 3 times
   - On permanent failure: `status: failed`, log error

6. Rate limit: max 1 alert per watch per day across all permits (not per permit — to avoid inbox flooding during events with many signs)

7. Build verification email template (used by Phase 3 watch creation)
   - Subject: "Verify your tow-away alert for [address]"
   - Single verify link, expires 48 hours

8. Build watch canceled confirmation email template

**Exit criteria:**
- Verified users receive real alert emails
- Send history visible in Firestore
- Failed sends can be retried
- Delivery is decoupled from ingest and matching

---

## Phase 6: Observability ⬜

**Goal:** Make the service operable before public launch.

**Steps:**

1. Structured logging across all layers
   - Standardized fields: `job`, `functionName`, `permitSource`, `sourceId`, `watchRequestId`, `alertId`, `runId`, `status`
   - Log lifecycle events: ingest started, record upserted, match computed, alert created, email sent/failed

2. Ingest run summary logging
   - Log to `ingestRuns`: `recordsFetched`, `recordsInserted`, `recordsUpdated`, `recordsSkipped`, `recordsFailed`, `alertsQueued`

3. Cloud Monitoring alerts:
   - Function error rate > threshold
   - Ingest run returns 0 records (likely API change)
   - Email send failure spike

4. Dead-letter handling
   - Alerts stuck in `pending` for > 24 hours → flag for manual review
   - Permits stuck in `matchingStatus: pending` for > 1 hour → flag for retry

5. Abuse prevention
   - Max 3 active watches per email address
   - Rate limit `createWatchRequest` to 10 requests/IP/hour

**Exit criteria:**
- Operational issues detectable before users report them
- Each permit traceable from fetch → normalization → match → email

---

## Phase 7: Frontend MVP ⬜

**Goal:** Minimum web UI on top of the proven backend pipeline.

**Steps:**

1. Create landing page: explain the problem, how it works, and what to expect
2. Watch signup form: address autocomplete (Mapbox Places API) + email input
3. Connect to `createWatchRequest` endpoint
4. Verification success/failure page
5. Manage-watch page (driven by signed manage token in emails)
6. FAQ page: data sources, confidence levels, privacy, deletion
7. Mobile-first responsive layout

**Exit criteria:**
- User can visit the site, sign up, verify, and receive alerts end to end

---

## Phase 8: QA and launch ⬜

**Steps:**

1. Unit tests for normalization and haversine distance
2. Integration tests for ingest flow against fixture data
3. Matching tests with known addresses and permit records
4. Deduplication behavior tests
5. Email delivery tests in staging environment
6. Terms of service and privacy policy pages
7. Verified sender domain for Resend (SPF, DKIM, DMARC)
8. Backfill run against 30 days of historical DataSF permit data
9. Limited beta with 5–10 test users with real SF addresses

**Exit criteria:**
- System is stable enough for controlled public rollout

---

## Recommended implementation sequence

```
Phase 3: Watch management  (need watches to test matching)
Phase 4: Matching layer    (need normalized permits — already in Firestore)
Phase 5: Notification      (need alert candidates from matcher)
Phase 6: Observability     (before deploying to prod)
Phase 7: Frontend          (only after backend is end-to-end)
Phase 8: QA + launch
```

---

## First executable milestone

**Backend vertical slice — target state:**

| Requirement | Status |
|---|---|
| One verified watch request in Firestore | ⬜ |
| One ingest run writing normalized permits | ⬜ |
| One changed permit marked `matchingStatus: pending` | ⬜ |
| One alert candidate created by matcher | ⬜ |
| One real email sent by notification worker | ⬜ |

Once this milestone works, the highest-risk parts of the product are proven and frontend becomes low-risk.

---

## File structure reference

```
functions/src/
├── index.ts                        # Function exports
├── jobs/
│   ├── pollPermits.ts              ⬜ Phase 2 — daily DataSF ingest
│   ├── processPermitMatches.ts     ⬜ Phase 4 — matching worker
│   ├── processPendingAlerts.ts     ⬜ Phase 5 — notification worker
│   └── purgeExpiredWatches.ts      ⬜ Phase 3 — watch TTL cleanup
├── http/
│   ├── createWatchRequest.ts       ⬜ Phase 3
│   ├── verifyWatchRequest.ts       ⬜ Phase 3
│   ├── cancelWatchRequest.ts       ⬜ Phase 3
│   └── testIngest.ts               ⬜ Phase 2 — local testing only
├── lib/
│   ├── fetchDataSF.ts              ⬜ Phase 2 — DataSF API client
│   ├── normalizePermit.ts          ⬜ Phase 2 — record normalization
│   ├── geohash.ts                  ⬜ Phase 2 — geohash calculation
│   ├── geocode.ts                  ⬜ Phase 3 — Mapbox geocoding
│   ├── distance.ts                 ⬜ Phase 4 — haversine distance
│   ├── matchPermitToWatch.ts       ⬜ Phase 4 — matching logic
│   ├── sendEmail.ts                ⬜ Phase 3/5 — Resend wrapper
│   └── logger.ts                   ⬜ Phase 1 — structured logging
└── types/
    ├── permit.ts                   ⬜ Phase 2
    ├── watchRequest.ts             ⬜ Phase 3
    └── alert.ts                    ⬜ Phase 4
```
