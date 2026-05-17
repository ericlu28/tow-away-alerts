## Tow-Away Alerts Implementation Guide

### Purpose
This document translates [plan.md](/Users/ericlu/Dev/tow-away-alerts/plan.md) into a step-by-step execution sequence.

Use `plan.md` for product scope and architecture decisions.
Use this file for implementation order, concrete tasks, and milestone checkpoints.

---

## Working rules

### Implementation priorities
1. Build backend first.
2. Prove the alert pipeline end to end before investing in frontend polish.
3. Keep each layer independently testable:
   - watch-management
   - ingest
   - matching
   - notification
4. Do not combine all work into one function or one deploy step.

### Definition of done for MVP
- A user can create a watch with an address and email.
- The watch can be verified by email.
- The system ingests DataSF permit data on a schedule.
- New or changed permits are matched asynchronously against active watches.
- Matching creates alert records without duplicates.
- Pending alerts are emailed successfully.
- A basic frontend can drive the flow end to end.

---

## Phase 0: Project setup and decisions

### Goal
Lock the minimum implementation decisions before scaffolding services.

### Steps
1. Confirm DataSF dataset `sftu-nd43` as the MVP permit source.
2. Confirm Firebase as the backend platform.
3. Confirm Firestore as the durable store and async handoff layer.
4. Confirm email as the only alert channel for MVP.
5. Confirm the initial geocoding provider.
6. Confirm the initial email provider.
7. Confirm development and production Firebase environments.
8. Confirm the first deployment region for Functions.

### Output
- Finalized MVP technical choices.
- No unresolved platform questions blocking backend setup.

### Exit criteria
- We can scaffold the backend without revisiting foundational decisions.

---

## Phase 1: Firebase foundation

### Goal
Set up the Firebase base needed for all backend layers.

### Steps
1. Create the Firebase development project.
2. Create the Firebase production project.
3. Enable Firestore.
4. Enable Cloud Functions.
5. Configure Firebase CLI project aliases.
6. Define secret inventory:
   - DataSF app token
   - geocoding API key
   - email API key
   - sender email configuration
7. Define deployment rules for `dev` and `prod`.
8. Add Firestore rules and index files to the repo.

### Output
- Working Firebase environments with clear separation.

### Exit criteria
- Local CLI can target both environments cleanly.
- Firestore and Functions are enabled and ready.

---

## Phase 2: Functions project scaffold

### Goal
Create the backend codebase structure around the four layers.

### Steps
1. Initialize `functions/` with TypeScript.
2. Set up linting, formatting, and TypeScript build commands.
3. Create the base module structure:
   - `jobs/`
   - `http/`
   - `lib/`
   - `types/`
4. Create placeholder entry points for:
   - scheduled ingest
   - matcher worker
   - notification worker
   - watch creation
   - watch verification
   - watch cancellation
5. Add shared types for:
   - raw permit records
   - normalized permits
   - watch requests
   - alerts
6. Add a logging utility wrapper.
7. Add a minimal test runner for pure logic modules.

### Output
- Clean backend project layout aligned to architecture.

### Exit criteria
- The Functions project builds locally.
- The module structure supports all four layers.

---

## Phase 3: Firestore schema and async workflow state

### Goal
Define the collections and state transitions that connect the backend layers.

### Steps
1. Create the `watchRequests` collection design.
2. Create the `permitSnapshots` collection design.
3. Create the `alerts` collection design.
4. Create the `ingestRuns` collection design.
5. Define document ID rules for permits and alerts.
6. Define state fields for `permitSnapshots`:
   - ingest status
   - matching status
   - active/inactive state
7. Define state fields for `alerts`:
   - pending
   - sending
   - sent
   - failed
   - suppressed or deduped if needed
8. Define required indexes for:
   - nearby active watches
   - permits awaiting matching
   - pending alerts
   - recent ingest runs
9. Confirm Firestore security model:
   - backend-owned collections are not directly public
   - frontend goes through backend endpoints

### Output
- Firestore schema designed around the async pipeline.

### Exit criteria
- Every backend handoff has a clear collection and state model.

---

## Phase 4: Local development workflow

### Goal
Make the backend runnable and testable locally before real integration.

### Steps
1. Configure the Firebase Emulator Suite for Functions and Firestore.
2. Add local environment configuration for secrets and provider stubs.
3. Create fixture data from the DataSF dataset.
4. Create seeded local watch requests.
5. Add local scripts for:
   - starting emulators
   - building Functions
   - seeding Firestore
   - running ingest against fixture data
   - running matcher
   - running notification worker
6. Verify the local async flow:
   - create a watch
   - ingest fixture permits
   - mark changed permits
   - process matching
   - create alerts
   - process notifications

### Output
- Repeatable local workflow for backend development.

### Exit criteria
- A teammate can test the entire alert pipeline locally without deploying.

---

## Phase 5: Watch-management layer

### Goal
Implement the user-facing backend endpoints first so watches exist before matching.

### Steps
1. Implement address input validation.
2. Implement email validation.
3. Integrate geocoding at watch creation time.
4. Normalize and store the watched address.
5. Create the `createWatchRequest` endpoint.
6. Create the verification token flow.
7. Create the `verifyWatchRequestEmail` endpoint.
8. Create the `cancelWatchRequest` endpoint.
9. Add a basic watch management read path if needed.
10. Prevent unverified watches from receiving alerts.

### Output
- Users can create and manage watched parking locations.

### Exit criteria
- A watch can be created, verified, and canceled end to end.

---

## Phase 6: Ingest layer

### Goal
Poll the DataSF dataset and maintain normalized permit records.

### Steps
1. Implement the DataSF API client.
2. Add pagination support.
3. Add retry and timeout handling.
4. Create the normalization function for `sftu-nd43` records.
5. Map the raw dataset fields into the internal permit model.
6. Create the upsert logic for `permitSnapshots`.
7. Detect whether each permit is:
   - new
   - changed
   - unchanged
   - expired or inactive
8. Mark new or changed active permits as ready for matching.
9. Record run metrics in `ingestRuns`.
10. Schedule the ingest job.

### Output
- Permit ingestion works independently of matching or notifications.

### Exit criteria
- A scheduled run writes normalized permit state to Firestore reliably.

---

## Phase 7: Matching layer

### Goal
Evaluate changed permits against active watches and create alert candidates.

### Steps
1. Implement location lookup for active nearby watches.
2. Define the initial proximity strategy:
   - geohash search
   - same-street comparison
   - block or corridor confidence scoring
3. Implement match scoring:
   - high confidence
   - medium confidence
   - low confidence or ignore
4. Add duplicate protection based on watch-plus-permit identity.
5. Create the matcher worker for permits awaiting evaluation.
6. Write alert candidate records to `alerts`.
7. Update permit matching status after evaluation.
8. Add retry-safe behavior for matcher reruns.

### Output
- Matching becomes a standalone async stage.

### Exit criteria
- Changed permits generate deterministic alert candidates without duplicate alert creation.

---

## Phase 8: Notification layer

### Goal
Deliver alert candidates as real emails.

### Steps
1. Integrate the chosen email provider.
2. Create the email sending wrapper.
3. Create email templates for:
   - verify email
   - tow-risk alert
   - permit updated or extended
   - watch canceled
4. Implement the notification worker for pending alerts.
5. Track send attempts and delivery state.
6. Add retry behavior for transient email failures.
7. Prevent repeated sends for the same watch and permit unless the alert meaningfully changes.

### Output
- Alerts are delivered independently from ingest and matching.

### Exit criteria
- Pending alerts are sent successfully and delivery state is recorded.

---

## Phase 9: Observability and operations

### Goal
Make the backend safe to operate before public launch.

### Steps
1. Add structured logging across all four layers.
2. Standardize logging fields and correlation IDs.
3. Add ingest run summary logging.
4. Add match and alert counters.
5. Add monitoring for:
   - ingest failures
   - zero-record fetch anomalies
   - match failures
   - send failures
6. Add retry or dead-letter handling where needed.
7. Add basic abuse protection around watch creation.

### Output
- The backend can be monitored and debugged without guessing.

### Exit criteria
- Operational issues can be detected before users report them.

---

## Phase 10: Frontend MVP

### Goal
Add the minimum web experience once the backend pipeline is proven.

### Steps
1. Create the landing page.
2. Create the watch signup flow.
3. Add address autocomplete.
4. Connect signup to `createWatchRequest`.
5. Add verification success and failure states.
6. Create the manage-watch page.
7. Add FAQ and trust content.
8. Explain alert confidence and product limitations clearly.

### Output
- A user can use the service end to end through the website.

### Exit criteria
- Frontend successfully drives the backend flow for real users.

---

## Phase 11: QA and launch preparation

### Goal
Validate the product before limited release.

### Steps
1. Test normalization against real sample DataSF records.
2. Test matching with known addresses and expected outcomes.
3. Test deduplication behavior.
4. Test email verification and delivery.
5. Test watch cancellation and alert suppression.
6. Review logs and monitoring behavior during failures.
7. Add privacy policy and terms.
8. Verify sender-domain setup for email.
9. Run a limited beta with a small group of users.

### Output
- Launch-ready MVP with known operational behavior.

### Exit criteria
- The system is stable enough for a controlled public rollout.

---

## Recommended implementation sequence

1. Complete Phases 0 through 4 before building production logic.
2. Implement watch-management before matching so we have real watches to test with.
3. Implement ingest before matching so we have normalized permit records to process.
4. Implement matching before notification so alerts can be inspected before sending.
5. Implement notification before frontend so the backend is truly end to end.
6. Build the frontend only after the backend vertical slice works.

---

## First executable milestone

### Milestone
Backend vertical slice working end to end.

### What must exist
- one verified watch request
- one ingest run writing normalized permits
- one changed permit marked for matching
- one alert candidate created by the matcher
- one real email sent by the notification worker

### Why this matters
If this milestone works, the highest-risk parts of the product are proven:
- city data ingestion
- permit normalization
- match quality
- async orchestration
- alert delivery
