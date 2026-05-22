# Backlog

## Completed

### Backend

- [x] **Ingest** (`functions/src/jobs/pollPermits.ts`) — fetches DataSF permit data daily at 6:00 AM PT, normalizes, upserts to `permitSnapshots`. Uses `computeContentHash()` to detect changes and re-queue only changed active permits.
- [x] **Watch management**
  - `createWatchRequest` — geocodes address via Mapbox, writes unverified watch to Firestore, sends verification email via Resend
  - `verifyWatchRequest` — validates HMAC token, activates watch, sets 30-day expiry
  - `cancelWatchRequest` — validates cancel token (32-day TTL, `cancel|` prefix), marks watch as canceled
  - `purgeExpiredWatches` — runs at 2:00 AM PT; marks expired active watches, deletes unverified watches older than 7 days
- [x] **Matching** (`functions/src/jobs/processPermitMatches.ts`) — runs at 7:05 AM PT, queries `permitSnapshots` where `matchingStatus: pending`, finds nearby active watches via geohash + haversine, writes to `alerts`
- [x] **Notification** (`functions/src/jobs/processPendingAlerts.ts`) — runs at 7:30 AM PT, queries `alerts` where `status: pending`, sends alert emails via Resend with cancel link, retries up to 3 times on failure
- [x] **Firestore indexes** — composite indexes for all query patterns deployed

### Frontend

- [x] **Landing page** (`web/`) — React + Vite + Tailwind, deployed to Firebase Hosting at `tow-away-alerts.web.app`
  - Editorial design: Playfair Display headlines, Inter body, warm off-white palette, brick red accent
  - SFMTA tow-away photo hero with two-column layout
  - Stats row, How it works cards, sign-up form
  - Mapbox address autocomplete (`@mapbox/search-js-react`) with SF proximity bias
  - Client-side email and address validation
  - Success state after form submission

---

## Backlog

### High priority

- [ ] **Add `/verify` and `/cancel` frontend pages** — Replace the raw JSON responses from `verifyWatchRequest` and `cancelWatchRequest` with polished frontend pages. Add React Router, create `/verify?token=...` and `/cancel?token=...` routes that call the Cloud Functions and show a success/error UI.

- [ ] **Point `BASE_URL` to frontend domain** — Update `BASE_URL` in `functions/.env` from the Cloud Function URL to `https://tow-away-alerts.web.app` so verification and cancel links in emails point to the new frontend pages. *Depends on the `/verify` and `/cancel` pages being live first.*

### Normal

- [ ] **Fix PST hardcoding** — Timezone offset is hardcoded as `-08:00` (PST), which is off by 1 hour during PDT (daylight saving). Replace with proper `America/Los_Angeles` handling.

- [ ] **Add "support the creator" link** — Add a Buy Me a Coffee or Venmo link in the footer of the frontend. Subtle, not intrusive.

### Stretch goals

- [ ] **Same-side-of-street matching** — The current 100-meter radius match can fire for permits on the opposite side of the road. After the geohash + haversine filter identifies a candidate match, use an LLM to determine whether the permit sign is on the same side of the street as the watched address. The permit data includes a CNN (Centerline Network Node) identifying a specific block face, which may be enough structured data to determine side of street without an LLM — worth investigating first.
