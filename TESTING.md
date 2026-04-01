# Testing the Permit Polling Job

## Local Testing with Emulator

### 1. Start Firebase Emulators

```bash
firebase emulators:start
```

This will start:
- Functions emulator: http://localhost:5001
- Firestore emulator: http://localhost:8080
- Emulator UI: http://localhost:4000

### 2. Test with Fixture Data

Once emulators are running, trigger the test ingest endpoint:

```bash
curl http://localhost:5001/tow-away-alerts/us-central1/testIngest
```

This will:
- Load 3 sample permits from `functions/test/fixtures/datasf-sample.json`
- Normalize the records
- Write to local Firestore emulator
- Create an `ingestRuns` record
- Return the job results

### 3. View Results in Emulator UI

Open http://localhost:4000 and navigate to:

**Firestore tab:**
- Check `permitSnapshots` collection for 3 test permits
- Check `ingestRuns` collection for job metadata

**Logs tab:**
- View structured JSON logs from the ingest process

### 4. Test Idempotency

Run the curl command again:

```bash
curl http://localhost:5001/tow-away-alerts/us-central1/testIngest
```

The second run should:
- Show `recordsInserted: 0`
- Show `recordsUpdated: 3`
- Update `lastSeenAt` timestamp on existing permits

### 5. Inspect the Data

View a specific permit in Firestore:

```bash
# Using Firebase CLI (requires emulator to be running)
firebase firestore:read permitSnapshots/TEST-SIGN-001 --project demo-test
```

Or check in the Emulator UI at http://localhost:4000

## Testing the Scheduled Function

The `pollPermits` function is scheduled to run daily at 6 AM PT. To test it manually:

### Option 1: Deploy to Firebase and trigger manually

```bash
cd functions
npm run deploy

# Then trigger via Firebase console or CLI:
firebase functions:shell
> pollPermits()
```

### Option 2: Mock the schedule trigger locally

The scheduled function can't be triggered directly via HTTP in the emulator, but you can:

1. Temporarily change it to an HTTP function for testing
2. Or create a wrapper HTTP function that calls the core logic

## Sample Test Data

The fixture file contains 3 sample permits:

1. **TEST-SIGN-001** - Film shoot on Market St (Apr 1-3)
2. **TEST-SIGN-002** - Construction on Valencia St (Apr 2-15)
3. **TEST-SIGN-003** - Marathon route on Embarcadero (Apr 5)

## Expected Results

After running the test ingest, you should see:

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

## Troubleshooting

### Emulator won't start
- Ensure Java is installed: `java -version`
- Try: `firebase emulators:start --only functions,firestore`

### Functions won't deploy
- Check Firebase project is selected: `firebase use --add`
- Verify authentication: `firebase login`

### No data appears in Firestore
- Check emulator UI console for errors
- View function logs in the Emulator UI logs tab
- Check that fixture file exists and is valid JSON
