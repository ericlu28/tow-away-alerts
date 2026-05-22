# SF Tow-Away Alerts

San Francisco property owners are required to post temporary "No Parking — Tow-Away" signs at least 72 hours before enforcement begins. These signs appear overnight, cover only a short stretch of block, and are easy to miss.

This service watches the [DataSF permits API](https://data.sfgov.org/Transportation/Parking-Signs-Street-Space-Permits-DPT-Tow-Verific/sftu-nd43) and sends an email alert when a new tow-away permit appears within ~100 meters of a registered address — before enforcement begins.

## How it works

1. User registers a parking address and email via `createWatchRequest`
2. User clicks a verification link in the confirmation email
3. Daily: the service ingests new permits from DataSF
4. If a permit appears near a watched address, an alert email is sent
5. Watches expire after 30 days (or the user cancels)

## Architecture

Firebase Cloud Functions (Node 22, us-central1) connected through Firestore. Each pipeline stage reads a state field and writes the next — stages never call each other directly.

```
DataSF API
    │ daily at 6am PT
    ▼
pollPermits ──────────────► permitSnapshots
                                  │ matchingStatus: pending
                                  ▼
                      processPermitMatches ──► alerts
                                                  │ status: pending
                                                  ▼
                                       processPendingAlerts ──► Resend (email)
```

HTTP endpoints handle watch lifecycle: `createWatchRequest`, `verifyWatchRequest`, `cancelWatchRequest`.

## Setup

### Prerequisites

- [Firebase CLI](https://firebase.google.com/docs/cli): `npm install -g firebase-tools`
- Node 22
- A Firebase project (this repo uses `tow-away-alerts`)

### Environment variables

Create `functions/.env` (never committed). See `functions/.env.example` for the full list.

| Variable | Purpose | How to get it |
|---|---|---|
| `DATASF_APP_TOKEN` | DataSF API access | [data.sfgov.org](https://data.sfgov.org) → sign in → Developer Settings → Create New App Token |
| `MAPBOX_TOKEN` | Geocoding addresses | [mapbox.com](https://mapbox.com) → Account → API Tokens → Create a token (default public scopes) |
| `RESEND_API_KEY` | Sending email | [resend.com](https://resend.com) → API Keys → Create API Key |
| `RESEND_FROM_EMAIL` | Sender address | A verified domain in Resend → Domains. For testing only, `onboarding@resend.dev` works but only delivers to your Resend account email. |
| `WATCH_VERIFICATION_SECRET` | HMAC signing of verification tokens | Generate with `openssl rand -hex 32`. Never share or commit. |
| `BASE_URL` | Root URL for links in emails | `https://us-central1-tow-away-alerts.cloudfunctions.net` — set this before deploying `createWatchRequest` |

### Deploy

All commands run from `functions/`:

```bash
npm install
npm run build
firebase deploy --only functions:createWatchRequest,functions:verifyWatchRequest
```

To deploy a single function:
```bash
firebase deploy --only functions:<name>
```

After any source change, rebuild clean before deploying:
```bash
rm -rf lib && npm run build
```

### Run tests

```bash
cd functions
npm test                                              # all tests
npm test -- --testPathPattern=createWatchRequest     # single file
```

## Smoke test

After deploying, verify the full Phase 3 flow:

**1. Create a watch request**
```bash
curl -s -X POST \
  https://us-central1-tow-away-alerts.cloudfunctions.net/createWatchRequest \
  -H "Content-Type: application/json" \
  -d '{"address": "123 Market St, San Francisco, CA", "email": "you@example.com"}' | jq
```
Expected: `201` with `watchRequestId` and `message`.

Check Firestore → `watchRequests` → the returned doc ID:
- `status: "unverified"`, `emailVerifiedAt: null`, `expiresAt: null`

**2. Verify via email**

Click the link in the verification email (expires 48 hours).
Expected: `200 { "message": "Your alert is now active" }`

Check Firestore: `status: "active"`, `emailVerifiedAt` and `expiresAt` populated (~30 days out).

**3. Idempotency**

Click the same link again.
Expected: `200 { "message": "Your alert is already active" }` — no Firestore write.

**4. Error cases**
```bash
# Missing address → 400
curl -s -X POST .../createWatchRequest -H "Content-Type: application/json" \
  -d '{"email": "you@example.com"}' | jq

# Unresolvable address → 422
curl -s -X POST .../createWatchRequest -H "Content-Type: application/json" \
  -d '{"address": "zzzzzzz", "email": "you@example.com"}' | jq

# Tampered token → 400
curl -s ".../verifyWatchRequest?token=bad.token" | jq

# Missing token → 400
curl -s ".../verifyWatchRequest" | jq
```
