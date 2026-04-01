# Test Instructions for Permit Polling Job

## Prerequisites

1. **Install Java** (required for Firestore emulator):
   ```bash
   # On macOS:
   brew install openjdk@11
   
   # Add to PATH (add to ~/.zshrc):
   export PATH="/opt/homebrew/opt/openjdk@11/bin:$PATH"
   
   # Verify:
   java -version
   ```

2. **Build the functions:**
   ```bash
   cd functions
   npm run build
   ```

## Test Steps

### 1. Start Emulators

```bash
firebase emulators:start --only functions,firestore
```

Wait for output showing:
```
✔  All emulators ready!
┌─────────────────────────────────────────────────────────────┐
│ ✔  All emulators ready! It is now safe to connect your app. │
│ i  View Emulator UI at http://127.0.0.1:4000                │
└─────────────────────────────────────────────────────────────┘
```

### 2. Trigger Test Ingest

In a new terminal:

```bash
curl http://localhost:5001/tow-away-alerts/us-central1/testIngest
```

Expected response:
```json
{
  "success": true,
  "result": {
    "startedAt": "2026-03-31T...",
    "finishedAt": "2026-03-31T...",
    "status": "success",
    "recordsFetched": 3,
    "recordsInserted": 3,
    "recordsUpdated": 0,
    "recordsSkipped": 0,
    "recordsFailed": 0
  }
}
```

### 3. Verify Data in Firestore

**Option A: Emulator UI**
- Open http://localhost:4000
- Click "Firestore" tab
- Check collections:
  - `permitSnapshots` should have 3 documents
  - `ingestRuns` should have 1 document

**Option B: View specific document**
```bash
# View a specific permit
firebase firestore:read permitSnapshots/TEST-SIGN-001 --project demo-test
```

### 4. Test Idempotency

Run the curl command again:

```bash
curl http://localhost:5001/tow-away-alerts/us-central1/testIngest
```

Expected response should show:
```json
{
  "recordsInserted": 0,
  "recordsUpdated": 3
}
```

This confirms that running the job multiple times doesn't create duplicates.

### 5. Inspect Permit Data

Check that a permit has all expected fields:

```bash
# In the Emulator UI, select a document from permitSnapshots
# It should have:
- sourceId: "TEST-SIGN-001"
- sourceType: "datasf-sftu-nd43"
- startAt: ISO timestamp
- endAt: ISO timestamp
- location: { latitude, longitude }
- geohash: 7-character string
- isActive: boolean
- firstSeenAt: timestamp
- lastSeenAt: timestamp
- rawPayload: full original record
```

## Testing Date Parsing

The fixture includes various date/time formats:
- `04/01/2026` with `6:00 AM`
- `04/02/2026` with `7:00 AM`
- `04/05/2026` with `5:00 AM`

Verify that:
- All dates are parsed to valid ISO timestamps
- Times are correctly converted to UTC
- `isActive` is calculated correctly based on current date

## Testing Geohash Calculation

Sample geohashes from fixture data:
- Market St (37.7851, -122.4071) → `9q8yyk...`
- Valencia St (37.7648, -122.4214) → `9q8yv...`
- Embarcadero (37.7946, -122.3935) → `9q8zn...`

Check that geohash field is populated and is 7 characters long.

## Testing Error Handling

### Test with Invalid Data

Create a bad fixture file:

```json
{
  "data": [
    {
      "SignID": null,
      "Latitude": 0,
      "Longitude": 0
    }
  ]
}
```

The function should:
- Skip invalid records
- Log warnings
- Return `recordsSkipped: 1`
- Not crash

## Production Testing

Once ready to test with real DataSF API:

1. **Set environment variable:**
   ```bash
   # In Firebase Console > Functions > Configuration
   # Add secret: DATASF_APP_TOKEN
   ```

2. **Deploy function:**
   ```bash
   cd functions
   npm run deploy
   ```

3. **Manually trigger:**
   ```bash
   firebase functions:shell
   > pollPermits()
   ```

4. **Check results:**
   - View logs in Firebase Console
   - Check Firestore console for new permits
   - Verify `ingestRuns` shows success

## Next Steps After Testing

Once polling works:
- Proceed to Phase 3: Matching engine
- Add watch request creation endpoints (Phase 5)
- Connect email alerts (Phase 4)
