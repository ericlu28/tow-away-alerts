## Tow-Away Alerts Execution Plan

### Product goal
Build a service that warns someone when a parked car in San Francisco may be at risk of towing because a temporary tow-away zone or street-space closure has been posted near the car's location.

### Core user flow
1. User enters where the car is parked.
2. User enters an email address and optionally a phone number later.
3. The watch-management layer stores and verifies the watch request.
4. The ingest layer polls city permit/sign data every day and writes normalized permit records.
5. The matching layer asynchronously evaluates new or changed permits against saved watch locations.
6. The notification layer asynchronously sends email alerts for any resulting alert candidates.

---

## Phase 0: Scope and assumptions

### Goal
Define the exact MVP boundary so we can ship a reliable first version quickly.

### Decisions for MVP
- City: San Francisco only.
- Alert channel: email only.
- Input: street address where the car is parked.
- Matching model: alert when a permit appears close enough to the watched address to plausibly affect parking on that block face.
- Cadence: daily polling job.
- User account model: no full auth required for MVP if each watch can be managed through email verification links.
- Primary permit source: DataSF dataset `sftu-nd43` ("Parking Signs / Street Space Permits aka: DPT Tow Verification List").
- Geocoding provider: Mapbox Geocoding API.
- Email provider: Resend.
- Default watch TTL: 30 days from creation. Watches expire automatically unless reactivated.
- Default match radius: 100 meters (~one SF city block). Configurable per watch later.
- Geospatial strategy: geohash prefix queries at 6-character precision (~1.2 km bounding box) to find candidates, then filter by actual haversine distance. No external geo library needed in Firestore.
- Verification token expiry: 48 hours. Unverified watches do not receive alerts and are purged after 7 days.
- Re-alert logic: re-alert on the same permit only if `startAt` or `endAt` changes by more than 2 hours, or if the permit was previously expired and reappears.

### Deliverables
- City data source confirmed: DataSF `sftu-nd43`. ✅
- Platform confirmed: Firebase Functions + Firestore. ✅
- Provider decisions locked: Mapbox (geocoding), Resend (email). ✅
- Watch TTL and match radius defined. ✅

### Exit criteria
- We know exactly what records we ingest, what we store, what triggers an alert, and what the user receives.

---

## Backend Plan

### Backend objective
Build and validate the full alert pipeline before any meaningful frontend work depends on it.

### Backend layers
1. Ingest layer
2. Matching layer
3. Notification layer
4. Watch-management layer

### Backend success criteria
- The system can fetch permit data reliably.
- The system can evaluate changed permits asynchronously.
- The system can generate and send alert emails without duplicate sends.
- Users can create and manage watches through backend endpoints.

---

## Phase 1: Backend foundation on Firebase

### Goal
Set up the backend services and project structure so data ingest, matching, and alerts can run automatically.

### Stack
- Firebase Functions for scheduled jobs and backend endpoints.
- Firestore for watches, permits, and alert logs.
- Firebase Secret Manager or environment config for API keys and email credentials.

### Target backend architecture
Use four backend layers, connected asynchronously through Firestore state transitions rather than one synchronous pipeline:

1. Ingest layer
Records from DataSF are fetched, normalized, and upserted into `permitSnapshots`.

2. Matching layer
Only new or materially changed permits are evaluated against active watches, producing alert candidates.

3. Notification layer
Pending alert candidates are sent as emails and tracked through delivery state.

4. Watch-management layer
User-facing backend actions create, verify, manage, and cancel watch requests.

### Asynchronous execution model
- A scheduled ingest function writes normalized permit records and marks whether each record is new, changed, unchanged, or expired.
- New or changed active permits are picked up by a matcher worker instead of being processed inline during ingest.
- The matcher writes alert candidate records into Firestore.
- A notification worker sends any unsent alerts and updates delivery status.
- Each stage is retryable on its own and can fail without forcing the entire pipeline to restart.

### Why this architecture
- Ingest can be retried without resending email.
- Matching can evolve independently as we learn where false positives happen.
- Notification failures are isolated from city-data polling failures.
- Firestore becomes the durable handoff layer between each stage.

### Work items
- Create the Firebase project and environments.
- Initialize Cloud Functions with TypeScript.
- Configure Firestore collections and indexes.
- Set up local emulation for functions and Firestore.
- Add structured logging and basic monitoring.

### Work item detail

#### Create the Firebase project
- Create a single Firebase project: `tow-away-alerts`.
- Enable Cloud Functions and Firestore.
- Establish the secret inventory:
  - DataSF app token
  - Mapbox API key
  - Resend API key
  - sender email/from name
- Decide the region for Functions. `us-central1` for MVP.

Deliverables:
- Firebase project exists and CLI is authenticated.
- Required secrets are identified.

#### Initialize Cloud Functions with TypeScript
- Initialize `functions/` using TypeScript rather than JavaScript so matching and normalization logic stays maintainable.
- Organize the code by responsibility instead of one large `index.ts`.
- Suggested structure:
  - `functions/src/index.ts` for exports
  - `functions/src/jobs/pollPermits.ts`
  - `functions/src/lib/normalizePermit.ts`
  - `functions/src/jobs/processPermitMatches.ts`
  - `functions/src/jobs/processPendingAlerts.ts`
  - `functions/src/http/createWatchRequest.ts`
  - `functions/src/http/verifyWatchRequest.ts`
  - `functions/src/http/cancelWatchRequest.ts`
  - `functions/src/lib/matchPermitToWatch.ts`
  - `functions/src/lib/createAlertCandidate.ts`
  - `functions/src/lib/sendEmail.ts`
  - `functions/src/lib/logger.ts`
  - `functions/src/types/`
- Add shared TypeScript types for:
  - raw DataSF records
  - normalized permit records
  - watch requests
  - alert candidates
  - alert payloads
- Add linting and formatting so the backend remains readable as it grows.
- Add a lightweight test setup for the pure logic modules first, especially normalization and matching.

Deliverables:
- Functions project builds locally.
- TypeScript compile, lint, and test commands exist.
- The repo has a clean module layout for ingest, matching, and notifications.

#### Configure Firestore collections and indexes
- Create the base collections:
  - `permitSnapshots`
  - `watchRequests`
  - `alerts`
  - `ingestRuns`
- Use the collections to reflect the async pipeline:
  - `permitSnapshots` is the handoff from ingest to matching
  - `alerts` is the handoff from matching to notification
- Define which fields are queryable and which are just stored for debugging.
- Design for the actual reads we expect:
  - nearby active watches by geohash or location bucket
  - permits waiting for matching
  - alerts by `watchRequestId + permitSnapshotId` for dedupe
  - alerts waiting to be sent
  - ingest runs ordered by newest first
- Add composite indexes only for the queries we know we need in MVP.
- Keep document IDs stable where possible:
  - permits keyed from source identity
  - alerts keyed from watch-plus-permit identity if that simplifies dedupe
- Write Firestore security rules based on the API shape:
  - backend-owned collections should not be public
  - public clients should not write directly to sensitive collections unless we intentionally expose that path
- Decide whether geospatial lookup will use:
  - geohash prefixes stored on documents, or
  - a simpler radius bucket approach for MVP

Deliverables:
- Collection schema is documented.
- Required composite indexes are checked into the repo.
- Security rules reflect backend-only ownership for protected data.

#### Set up local emulation for functions and Firestore
- Configure the Firebase Emulator Suite so we can run scheduled functions, HTTP/callable functions, and Firestore together locally.
- Seed local Firestore with a few watch requests and sample permit records for repeatable testing.
- Add scripts for the core local workflows:
  - start emulators
  - run Functions build in watch mode
  - load emulator seed data
  - run a local ingest test against fixture data
- Use fixture JSON responses from `sftu-nd43` so local testing does not depend on the live city API.
- Make sure secrets and config values have safe local equivalents.
- Test the full local loop:
  - create watch
  - run ingest
  - run matcher
  - verify alert candidate created
  - run notification worker
  - verify send state updated

Deliverables:
- Any teammate can boot the local backend with one or two commands.
- Core permit ingest and alert logic can be tested without deploying.

#### Add structured logging and basic monitoring
- Use structured JSON logs from Functions so each log entry includes fields we can filter on.
- Standardize log fields such as:
  - `job`
  - `functionName`
  - `permitSource`
  - `sourceId`
  - `watchRequestId`
  - `alertId`
  - `runId`
  - `status`
- Log the key lifecycle events:
  - ingest run started
  - page fetched
  - records normalized
  - record upserted
  - permit queued for matching
  - match computed
  - alert candidate created
  - email send attempted
  - email send succeeded or failed
- Add counters and summaries at the end of each ingest run:
  - fetched count
  - inserted count
  - updated count
  - skipped count
  - failed count
  - alerts generated count
- Set up basic monitoring and alerts in Google Cloud or Firebase:
  - function error rate
  - repeated ingest failure
  - sudden drop to zero fetched records
  - email send failure spikes
- Add a lightweight admin read path later, but for MVP the combination of `ingestRuns`, `alerts`, and Cloud logs is enough.

Deliverables:
- We can trace a permit from fetch through normalization to email send.
- Failures are visible quickly instead of being discovered by users.

### Suggested Firestore collections

#### `permitSnapshots`
Stores normalized permit or sign records fetched from the city data source.

Suggested fields:
- `sourceId`
- `sourceType`
- `ingestStatus`
- `matchingStatus`
- `rawStatus`
- `startAt`
- `endAt`
- `streetName`
- `crossStreetFrom`
- `crossStreetTo`
- `fullText`
- `location`
- `geohash`
- `lastSeenAt`
- `firstSeenAt`
- `isActive`
- `lastMatchedAt`
- `rawPayload`

#### `watchRequests`
Stores each user’s parked-car watch.

Suggested fields:
- `email`
- `addressInput`
- `normalizedAddress`
- `location`
- `geohash`
- `radiusMeters`
- `vehicleNotes`
- `status`
- `emailVerifiedAt`
- `createdAt`
- `updatedAt`

#### `alerts`
Tracks alert candidates and notification attempts.

Suggested fields:
- `watchRequestId`
- `permitSnapshotId`
- `alertType`
- `reason`
- `matchConfidence`
- `status`
- `createdAt`
- `sendAttemptCount`
- `sentAt`
- `deliveryStatus`
- `providerMessageId`

#### `ingestRuns`
Stores polling job history for observability.

Suggested fields:
- `startedAt`
- `finishedAt`
- `status`
- `recordsFetched`
- `recordsInserted`
- `recordsUpdated`
- `errorSummary`

### Exit criteria
- Firebase project is live.
- Firestore schema is defined.
- Functions project builds and deploys cleanly.
- We can run a scheduled function and store test records.

---

## Phase 2: Daily permit polling job

### Goal
Automatically fetch new parking restriction or street-space permit records every day.

### Source for MVP
- DataSF API endpoint:
  - `https://data.sfgov.org/api/v3/views/sftu-nd43/query.json?pageNumber=1&pageSize=10&app_token=<token>`
- Dataset page:
  - `https://data.sfgov.org/d/sftu-nd43`

### Work items
- Use DataSF dataset `sftu-nd43` as the initial source for temporary parking signs and street space permits.
- Build a scheduled Firebase Function that runs daily.
- Fetch source records with pagination and retry handling.
- Normalize the source into a stable internal permit format.
- Upsert records into Firestore rather than creating duplicates.
- Mark records as inactive when they disappear or expire.
- Mark new or materially changed active permits as ready for matching.
- Record each job run in `ingestRuns`.

### Fields to normalize from `sftu-nd43`
- `DateTimeEntered`
- `DateTimePosted`
- `UpdatedOn`
- `Category`
- `Source`
- `SignType`
- `CompanyName`
- `CompanyPhone`
- `PermitNumber`
- `NumberOfSigns`
- `StartDate`
- `EndDate`
- `StartTime`
- `EndTime`
- `Notes`
- `24HourEnforcement`
- `SignID`
- `SideOfStreet`
- `location`
- `address`
- `cnn`
- `StreetFrontageFeet`
- `Block`
- `Lot`
- `Latitude`
- `Longitude`

### Implementation notes
- Prefer idempotent upserts keyed by source ID plus source type.
- Store raw payloads for debugging.
- Normalize dates and times to one timezone consistently.
- Keep normalization logic separate from fetch logic.
- Treat `SignID` as the first candidate unique record key, and fall back to a compound key if needed after inspecting real data.
- Keep both the original `location` text and parsed geospatial fields because block-face text may be important for confidence scoring.
- Do not send alerts directly from the ingest job. Ingest should only write permit state and queue matching work asynchronously.

### Failure handling
- If the poll fails, log the failure and keep the last successful dataset.
- If the source returns malformed records, skip bad rows and continue.
- Add alerting for repeated ingest failures.

### Exit criteria
- A daily scheduled run fetches permit data automatically.
- New and changed records appear in Firestore.
- Duplicate records are not created on re-runs.
- New and changed active permits are clearly marked for downstream matching.

---

## Phase 3: Matching engine

### Goal
Determine whether a newly fetched permit is close enough to a saved parked-car address to warrant an alert.

### Layer responsibility
This phase owns only the matching layer. It consumes changed permits from Firestore and produces alert candidate records asynchronously.

### MVP matching strategy
- Geocode the user-entered address when the watch is created.
- Store a point location and a conservative search radius.
- For each new or changed permit awaiting evaluation, compare against nearby watch requests using geohash or bounding-box lookup.
- Trigger a potential tow-risk alert when:
  - the permit is active soon, and
  - the permit location falls within the configured radius or same block corridor, and
  - no identical alert has already been sent for that watch and permit.

### Work items
- Add address normalization and geocoding.
- Build a matcher worker that processes permits flagged for evaluation.
- Add Firestore queries for nearby watches.
- Implement a scoring model:
  - same street and same block range = high confidence
  - nearby same street = medium confidence
  - nearby but ambiguous = low confidence or no alert in MVP
- Add de-duplication logic so the same permit does not spam the same watcher.
- Write alert candidate records instead of sending emails directly.
- Update permit matching status after processing so retries are controlled.

### Recommended MVP rule
Start simple and bias toward false positives over missed tows, but label certainty in the email:
- "Likely affects your block"
- "May affect your parking nearby"

### Exit criteria
- The system can take a permit record and deterministically decide whether to notify each affected watch.
- Duplicate alerts are prevented.
- Matching runs independently of ingest and leaves pending notifications for the next layer.

---

## Phase 4: Email alert automation

### Goal
Automatically notify users when a permit may affect where their car is parked.

### Layer responsibility
This phase owns only the notification layer. It consumes pending alert records and is not responsible for permit fetching or matching.

### Work items
- Choose an email provider such as SendGrid, Postmark, or Resend.
- Build a mailer wrapper in Firebase Functions.
- Create email templates for:
  - verify your email
  - new tow-risk alert
  - permit updated or extended
  - watch canceled
- Build a notification worker that processes pending alert candidates asynchronously.
- Log every send attempt and terminal result into `alerts`.

### Email content for MVP
- Subject line that clearly signals urgency.
- Watched address.
- Permit start and end window.
- Nearby street details.
- Confidence label.
- Link to manage or remove the watch.

### Safety controls
- Require email verification before enabling alerts.
- Rate-limit repeated alerts.
- Send at most one alert per permit per watch unless the permit meaningfully changes.
- Retry transient delivery failures without regenerating alerts from scratch.

### Exit criteria
- Verified users receive real emails.
- Send history is visible in Firestore.
- Failed sends can be retried or inspected.
- Notification delivery is decoupled from both ingest and matching.

---

## Phase 5: Public API and watch creation endpoints

### Goal
Expose the backend needed for the future frontend.

### Layer responsibility
This phase owns the watch-management layer for all user-facing backend actions.

### Endpoints or callable functions
- `createWatchRequest`
- `verifyWatchRequestEmail`
- `listUserWatches` or token-based manage page
- `cancelWatchRequest`
- `previewTowRisk` for frontend previewing

### Work items
- Validate email and address input.
- Geocode address at creation time.
- Store watch request in Firestore.
- Send verification email.
- Protect management actions with signed tokens or one-time links.

### Exit criteria
- A client can create, verify, and cancel watch requests without manual intervention.

---

## Phase 6: Admin and observability

### Goal
Make the service operable before public launch.

### Work items
- Add dashboards for ingest success, permit counts, watch counts, and alert counts.
- Add dead-letter handling or retry logic for failed sends.
- Add audit logs for changed permit records.
- Add basic abuse prevention around watch creation.

### Exit criteria
- We can tell whether the system is healthy without reading raw logs.

---

## Frontend Plan

### Frontend objective
Build a simple, trustworthy public experience on top of a backend pipeline that already works end to end.

### Frontend success criteria
- A user can understand the service in seconds.
- A user can create and verify a watch with minimal friction.
- A user can manage or cancel alerts without support.
- The product clearly explains confidence, limitations, and trust boundaries.

---

## Phase 7: Frontend MVP

### Goal
Build the public website only after the backend alert pipeline works.

### Main pages
- Landing page explaining the problem and how it works.
- Watch signup page with address and email form.
- Email verification confirmation page.
- Manage alerts page.
- FAQ and trust page explaining data sources and limitations.

### Frontend requirements
- Fast address entry with autocomplete.
- Clear explanation that alerts are best-effort, not a guarantee.
- Mobile-first flow because many users will sign up on their phone.
- Frictionless form with only the minimum inputs.

### Frontend phases

#### Phase 7A: Basic functional UI
- Connect form to `createWatchRequest`
- Show success state
- Handle verification and cancellation

#### Phase 7B: Trust-building UX
- Show sample alert email
- Explain how often checks run
- Explain confidence levels
- Explain privacy and deletion policy

#### Phase 7C: Conversion improvements
- Add social proof or local relevance
- Add optional SMS waitlist
- Add reminder copy for long trips and alternate side parking

### Exit criteria
- A user can visit the site, submit a watch, verify their email, and receive alerts end to end.

---

## Phase 8: Quality, testing, and launch

### Goal
Reduce bad alerts and missed alerts before wider release.

### Testing plan
- Unit tests for normalization and matching logic.
- Integration tests for scheduled ingest flow.
- Email delivery tests in staging.
- Manual tests with known permit records and sample addresses.

### Pre-launch checklist
- Terms and privacy policy.
- Monitoring and error alerts.
- Rate limits and bot protection.
- Verified sender domain for email.
- Backfill run against recent permit history if available.

### Exit criteria
- We trust the system enough to launch to a limited group of users.

---

## Recommended build order

### Backend-first build order

1. Firebase project setup and Firestore schema.
2. Watch-management endpoints and address geocoding.
3. Daily polling job for city permit data.
4. Asynchronous matching worker.
5. Asynchronous notification worker and email delivery.
6. Admin visibility and operational safeguards.

### Frontend build order

1. Landing page and signup flow.
2. Email verification and success states.
3. Watch management page.
4. FAQ, trust, and product education pages.
5. Conversion and polish improvements.

---

## Recommended first implementation milestone

Build a backend-only vertical slice:
- one scheduled function polls DataSF dataset `sftu-nd43` daily
- one watch-management endpoint creates a watch from address + email
- one Firestore collection stores normalized permits and marks changed records for matching
- one matcher worker checks changed permits against watches and creates alert candidates
- one notification worker sends pending alerts by email

If this works end to end, the frontend becomes much easier and much lower risk.
