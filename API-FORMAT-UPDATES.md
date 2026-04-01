# API Format Updates

## Changes Made Based on Real DataSF API Response

The actual DataSF API response format differs from initial assumptions. All code has been updated to match the real format.

## Key Differences

### 1. Field Names Are Lowercase
**Real format:** `signid`, `companyname`, `startdate`, `location_1`  
**Initial assumption:** `SignID`, `CompanyName`, `StartDate`, `location`

### 2. Response Is Direct Array
**Real format:**
```json
[
  { "signid": "123", ... },
  { "signid": "456", ... }
]
```

**Initial assumption:**
```json
{
  "data": [
    { "signid": "123", ... }
  ]
}
```

### 3. Additional Metadata Fields
The API includes row metadata:
- `:id` - Unique row identifier
- `:version` - Row version
- `:created_at` - Record creation timestamp
- `:updated_at` - Record update timestamp

### 4. Location Fields
- `location_1` - Text description (e.g., "19TH AVE: IRVING ST to JUDAH ST")
- `location_2` - Object with lat/lng and human_address
- Both `latitude`/`longitude` as strings AND `location_2` object exist

### 5. Time Format Without AM/PM
**Real format:** `"7:00"`, `"18:00"` (24-hour or ambiguous)  
**Updated logic:** Infer AM/PM based on context (< 12 assumed AM for start, >= 12 for end times)

### 6. 24-Hour Enforcement Field
**Real format:** `_24hourenforcement` (with underscore prefix)  
**Values:** `"Y"` or `"N"`

## Updated Code

### types/permit.ts
- Changed all field names to lowercase
- Changed `DataSFResponse` from object to array type
- Added metadata fields (`:id`, `:version`, etc.)
- Added `location_2` nested object structure

### lib/fetchDataSF.ts
- Changed response parsing from `response.data.data` to `response.data`
- Validates `Array.isArray(response.data)` directly

### lib/normalizePermit.ts
- Updated all field accesses to lowercase (e.g., `raw.signid` not `raw.SignID`)
- Changed location field from `raw.location` to `raw.location_1`
- Added fallback to `location_2` for coordinates if main fields are 0
- Updated 24-hour enforcement check to use `_24hourenforcement`
- Enhanced time parsing to handle times without AM/PM suffix

### test/fixtures/datasf-sample.json
- Completely restructured to match real API format
- Changed from `{ "data": [...] }` to direct array `[...]`
- Changed all field names to lowercase
- Added metadata fields
- Added `location_2` objects
- Changed time format from "6:00 AM" to "6:00"

### http/testIngest.ts
- Updated to parse array directly: `Array.isArray(fixtureData) ? fixtureData : []`

## Field Mapping Reference

| DataSF Field (lowercase) | Internal Field | Type | Notes |
|-------------------------|----------------|------|-------|
| `signid` | `sourceId` | string | Document ID |
| `signtype` | `rawStatus` | string | TOW-AWAY, NO PARKING, etc. |
| `startdate` | `startAt` | ISO string | Parsed with starttime |
| `enddate` | `endAt` | ISO string | Parsed with endtime |
| `starttime` | (combined) | - | "7:00" format |
| `endtime` | (combined) | - | "18:00" format |
| `location_1` | `address` (partial) | string | Street description |
| `address` | `address` | string | Street number |
| `latitude` / `location_2.latitude` | `latitude` | number | Prefer location_2 if main is 0 |
| `longitude` / `location_2.longitude` | `longitude` | number | Prefer location_2 if main is 0 |
| `companyname` | `companyName` | string | - |
| `companyphone` | `companyPhone` | string | - |
| `permitnumber` | `permitNumber` | string | - |
| `category` | `category` | string | - |
| `source` | `source` | string | DPW, BSMPermits, etc. |
| `sideofstreet` | `sideOfStreet` | string | N, S, E, W, Both |
| `numberofsigns` | `numberOfSigns` | number | - |
| `_24hourenforcement` | `is24HourEnforcement` | boolean | "Y" or "N" |
| `notes` | `notes` | string | - |

## Testing With Real Data

The test fixture now mirrors actual DataSF records:

**Sample 1:** Film production permit on Market St
- Start: April 1, 2026 at 6:00 (6 AM)
- End: April 3, 2026 at 18:00 (6 PM)
- Type: TOW-AWAY NO PARKING

**Sample 2:** Construction permit on Valencia St  
- Start: April 2, 2026 at 7:00 (7 AM)
- End: April 15, 2026 at 17:00 (5 PM)
- Type: TOW-AWAY NO STOPPING

**Sample 3:** Special event (marathon) on Embarcadero
- Start: April 5, 2026 at 5:00 (5 AM)
- End: April 5, 2026 at 14:00 (2 PM)
- Type: TOW-AWAY NO PARKING
- 24-hour enforcement: Yes

## Verification Steps

After running `testIngest`, verify in Firestore that:

1. **Field names are normalized:**
   - `signid` (source) → `sourceId` (internal)
   - `companyname` → `companyName`
   - etc.

2. **Dates are parsed correctly:**
   - "04/01/2026" + "6:00" → ISO timestamp
   - Times without AM/PM are interpreted correctly

3. **Geohash is calculated:**
   - 7-character string like `9q8yyk7`

4. **Active status is calculated:**
   - Based on whether permit is within next 7 days

5. **Raw payload is preserved:**
   - Original record stored in `rawPayload` field

All code changes are complete and build successfully.
