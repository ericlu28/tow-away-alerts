# SF Tow-Away Alerts — Technical Spec

## Problem

San Francisco property owners and contractors are required to post temporary "No Parking — Tow-Away" signs at least 72 hours before enforcement begins. These signs appear overnight, cover only a short stretch of block, and are easy to miss. Cars that aren't moved get towed.

The City publishes all of these permits through a public API in near-real-time. Nobody surfaces them proactively to residents.

---

## Solution

A daily polling service that:
1. Fetches all temporary street-space permits from the DataSF API
2. Matches new or changed permits against user-registered addresses
3. Sends an email alert when a permit appears within roughly one city block of a watched address

Users register their parking spot and email once. They get a heads-up before enforcement begins.

---

## Data Source

**DataSF dataset `sftu-nd43`** — "Parking Signs / Street Space Permits (DPT Tow Verification List)"

Published by the San Francisco Municipal Transportation Agency (SFMTA) and updated continuously. Each record represents a temporary street-space permit: construction work, film shoots, utility projects, and similar events requiring temporary no-parking enforcement.

API endpoint:
```
GET https://data.sfgov.org/api/v3/views/sftu-nd43/query.json
    ?pageNumber=1&pageSize=1000&app_token=<token>
```

Key fields used:

| Raw field | Meaning |
|---|---|
| `signid` + `cnn` | Unique permit sign on a specific block face |
| `startdate` / `enddate` + `starttime` / `endtime` | Enforcement window |
| `streetname`, `crossstreetfrom`, `crossstreetto` | Block location |
| `latitude`, `longitude` | Coordinates |
| `category` | Permit type (Construction, Film, etc.) |

**Why `signid-cnn` as the unique key, not `signid` alone:** the same permit sign can cover multiple block faces with different CNN (Centerline Network Number) values. Using `signid` alone would merge distinct enforcement zones into a single record.

---

## User Flow

```
User enters address + email
        ↓
System geocodes address, creates watch, sends verification email
        ↓
User clicks verify link (expires 48 hours) → watch becomes active
        ↓
Daily: system ingests new permits from DataSF
        ↓
If a new or changed permit is within ~100 m of the watched address
        ↓
User receives email alert with permit details and dates
        ↓
Watch expires after 30 days (or user cancels at any time)
```

---

## Architecture

The backend runs as Firebase Cloud Functions connected through Firestore. No stage calls the next directly — each writes state and exits; the next reads it on its own schedule. This keeps every stage independently retryable and observable.

### Pipeline

```
DataSF API
    │
    │  daily at 6am PT
    ▼
pollPermits ──────────────► permitSnapshots
                                  │
                                  │  matchingStatus: pending
                                  ▼
                      processPermitMatches ──► alerts
                                                  │
                                                  │  status: pending
                                                  ▼
                                       processPendingAlerts ──► Resend (email)
```

### Functions

**`pollPermits`** — scheduled daily, 6am PT  
Fetches all pages from the DataSF API, normalizes each record into a stable internal format, and upserts to `permitSnapshots`. Change detection via content hash: only new or materially changed active permits are re-queued for matching.

**`processPermitMatches`** — scheduled or triggered  
Queries `permitSnapshots` where `matchingStatus: pending`. For each permit, finds nearby active watches using a geohash prefix query, filters to exact haversine distance ≤ watch radius, and writes alert records to `alerts`. Updates `matchingStatus: complete` when done.

**`processPendingAlerts`** — scheduled  
Queries `alerts` where `status: pending`. Checks the watch is still active, sends the email via Resend, and records the delivery status. Retries transient failures up to 3 times before marking as failed.

**`createWatchRequest`** — HTTP  
Validates input, geocodes the address via Mapbox, generates a signed verification token, writes the watch to `watchRequests` with `status: unverified`, and sends the verification email.

**`verifyWatchRequest`** — HTTP  
Validates the token signature and expiry, sets `status: active`, records `emailVerifiedAt`, and sets `expiresAt` to 30 days from now.

**`cancelWatchRequest`** — HTTP  
Validates the cancel token, sets `status: canceled`, suppresses any pending alerts for this watch.

**`purgeExpiredWatches`** — scheduled daily  
Deletes unverified watches older than 7 days. Sets `status: expired` on active watches past their `expiresAt`.

---

## Data Model

### `permitSnapshots`
One document per unique permit sign, keyed by `signid-cnn`. Overwritten on each ingest run when content changes.

| Field | Type | Description |
|---|---|---|
| `sourceId` | string | `signid-cnn` |
| `sourceType` | string | `sftu-nd43` |
| `startAt` / `endAt` | ISO 8601 | Enforcement window |
| `streetName`, `crossStreetFrom`, `crossStreetTo` | string | Block location |
| `latitude`, `longitude` | number | Coordinates |
| `geohash` | string | 7-char geohash for spatial queries |
| `isActive` | boolean | True if enforcement window overlaps the next 7 days |
| `matchingStatus` | `pending` \| `complete` \| `skipped` | Pipeline state |
| `_contentHash` | string | Hash of mutable fields for change detection |
| `firstSeenAt` / `lastSeenAt` | ISO 8601 | Ingest timestamps |
| `rawPayload` | object | Original DataSF record (for debugging) |

### `watchRequests`
One document per user watch.

| Field | Type | Description |
|---|---|---|
| `email` | string | User's email |
| `addressInput` | string | Raw user-entered address |
| `normalizedAddress` | string | Mapbox-resolved address |
| `latitude`, `longitude` | number | Geocoded coordinates |
| `geohash` | string | 7-char geohash |
| `radiusMeters` | number | Match radius (default 100 m) |
| `status` | `unverified` \| `active` \| `expired` \| `canceled` | Lifecycle state |
| `createdAt` | ISO 8601 | — |
| `expiresAt` | ISO 8601 | 30 days after verification |
| `emailVerifiedAt` | ISO 8601 | Set when user clicks verify link |

### `alerts`
One document per watch-permit match, keyed by `watchRequestId_permitSnapshotId` for natural deduplication.

| Field | Type | Description |
|---|---|---|
| `watchRequestId` | string | Reference to the watch |
| `permitSnapshotId` | string | Reference to the permit |
| `matchConfidence` | `high` \| `medium` | How closely the permit overlaps the watched address |
| `status` | `pending` \| `sent` \| `failed` | Delivery state |
| `createdAt` | ISO 8601 | — |
| `sentAt` | ISO 8601 | Set on successful delivery |
| `sendAttemptCount` | number | For retry tracking |
| `providerMessageId` | string | Resend message ID |

### `ingestRuns`
One document per daily run. Used for observability only — no downstream reads.

| Field | Description |
|---|---|
| `startedAt`, `completedAt` | Run timestamps |
| `status` | `running` \| `complete` \| `failed` |
| `fetched`, `inserted`, `updated`, `skipped`, `failed` | Record counts |

---

## Services

| Purpose | Service |
|---|---|
| Functions runtime | Firebase Cloud Functions v2 (Node 22, us-central1) |
| Database | Firestore |
| Permit data | DataSF API — dataset `sftu-nd43` |
| Geocoding | Mapbox Geocoding API v5 |
| Email | Resend |

---

## Key Design Decisions

**Content hashing for change detection.**  
On each ingest run, a permit's mutable fields (dates, location, `isActive`) are hashed. If the hash matches the stored value, only `lastSeenAt` is bumped — the permit isn't re-queued for matching. This prevents re-alerting users for permits that haven't changed.

**`isActive` is recomputed on every poll.**  
A permit whose window starts in 3 days is active; one whose window ended yesterday is not. When a permit transitions into or out of the active window, its hash changes, which automatically re-queues it for matching. No separate scheduler or cleanup job is needed to catch these transitions.

**Geohash prefix + haversine two-pass query.**  
Firestore doesn't support native radius queries. Watch lookups use a 6-character geohash prefix (~1.2 km bounding box) as a coarse first pass, then filter the small candidate set by exact haversine distance. No external geo library required.

**Firestore as the inter-stage handoff.**  
Each pipeline stage reads a state field (`matchingStatus: pending`, `status: pending`) and writes the next state. Stages never call each other directly. This means an ingest failure can't cause a duplicate email, matching can be retried without re-fetching data, and each stage's health is independently observable.

**No user accounts.**  
Watches are managed entirely through signed one-time tokens delivered by email — one to verify, one to cancel. No passwords, no sessions.

---

## Current Status

| Component | Status |
|---|---|
| Ingest (`pollPermits`) | ✅ Deployed, running daily |
| Geocoding (`geocode.ts`) | ✅ Built, tested |
| Email wrapper (`sendEmail.ts`) | ✅ Built, tested |
| Watch management (HTTP endpoints) | 🔄 In progress |
| Matching (`processPermitMatches`) | ⬜ Not started |
| Notification (`processPendingAlerts`) | ⬜ Not started |
| Frontend | ⬜ Not started |
