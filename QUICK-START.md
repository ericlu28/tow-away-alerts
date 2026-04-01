# Quick Start: Testing Your Permit Polling Job

## Current Status

✅ All Phase 2 code implemented and building successfully  
✅ Code updated to match real DataSF API format (lowercase fields)  
✅ Test fixtures ready with 3 sample permits  
✅ TypeScript compilation and linting passing

## Test Right Now (3 Steps)

### Step 1: Start Emulators

```bash
firebase emulators:start --only functions,firestore
```

Wait for:
```
✔  All emulators ready! It is now safe to connect your app.
│ i  View Emulator UI at http://127.0.0.1:4000
```

### Step 2: Trigger Test Ingest

Open a new terminal and run:

```bash
curl http://localhost:5001/tow-away-alerts/us-central1/testIngest
```

You should see:
```json
{
  "success": true,
  "result": {
    "status": "success",
    "recordsFetched": 3,
    "recordsInserted": 3,
    "recordsUpdated": 0,
    "recordsSkipped": 0,
    "recordsFailed": 0
  }
}
```

### Step 3: View Results

Open http://localhost:4000 in your browser:

1. Click **Firestore** tab
2. Expand **permitSnapshots** collection → should show 3 documents
3. Click on **TEST-SIGN-001** to see:
   - `sourceId`: "TEST-SIGN-001"
   - `streetName`: "MARKET ST"
   - `startAt`: ISO timestamp
   - `geohash`: 7-character string (e.g., "9q8yyk7")
   - `isActive`: true/false
   - `rawPayload`: full original record

4. Go back and expand **ingestRuns** collection → should show 1 document with stats

## Test Idempotency

Run the curl command again:

```bash
curl http://localhost:5001/tow-away-alerts/us-central1/testIngest
```

Should show:
- `recordsInserted`: 0 (no new records)
- `recordsUpdated`: 3 (all existing records updated)
- `lastSeenAt` timestamp updated on all 3 permits

## What the Test Does

1. Loads 3 sample permits from `functions/test/fixtures/datasf-sample.json`
2. Normalizes each permit:
   - Parses dates: "04/01/2026" + "6:00" → ISO timestamp
   - Calculates geohash from coordinates
   - Determines if permit is active (within next 7 days)
   - Extracts street name from location
3. Upserts to Firestore using `signid` as document ID
4. Records job stats in `ingestRuns`

## If You Get Errors

### "Java not found"
```bash
brew install openjdk@11
echo 'export PATH="/opt/homebrew/opt/openjdk@11/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
java -version
```

### "Port already in use"
```bash
# Kill existing emulator
lsof -ti:5001 | xargs kill -9
lsof -ti:8080 | xargs kill -9
```

### "Function not found"
```bash
cd functions
npm run build
# Then restart emulators
```

## Production Deployment

When ready to deploy:

```bash
# Set your DataSF app token
firebase functions:secrets:set DATASF_APP_TOKEN

# Deploy the polling function
firebase deploy --only functions:pollPermits

# Manually trigger to test
firebase functions:call pollPermits

# Check logs
firebase functions:log --only pollPermits
```

The function will then run automatically every day at 6 AM PT.

## Next Phase

Once polling works, proceed to:
- **Phase 3:** Build the matching engine to compare permits against watch locations
- **Phase 5:** Create watch management endpoints (create/verify/cancel)
- **Phase 4:** Wire up email alerts when matches are found

---

**Questions?** See:
- `functions/TEST-INSTRUCTIONS.md` - Detailed testing guide
- `API-FORMAT-UPDATES.md` - Changes made for real API format
- `IMPLEMENTATION-SUMMARY.md` - Complete architecture overview
