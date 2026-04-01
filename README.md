# Tow-Away Alerts

A service that warns users when their parked car in San Francisco may be at risk of towing due to temporary tow-away zones or street-space closures.

## Setup

### Prerequisites

- Node.js 18+
- Java 11+ (required for Firestore emulator)
  ```bash
  # On macOS:
  brew install openjdk@11
  
  # Add to PATH in ~/.zshrc:
  export PATH="/opt/homebrew/opt/openjdk@11/bin:$PATH"
  
  # Reload shell and verify:
  source ~/.zshrc
  java -version
  ```
- Firebase CLI: `npm install -g firebase-tools`
- Firebase project created (see plan.md Phase 1)

### Initial Setup

1. **Install dependencies:**
   ```bash
   cd functions
   npm install
   ```

2. **Configure environment variables:**
   ```bash
   cd functions
   cp .env.example .env
   # Edit .env with your actual credentials
   ```

3. **Login to Firebase:**
   ```bash
   firebase login
   ```

4. **Build functions:**
   ```bash
   cd functions
   npm run build
   ```

### Local Development

Run the Firebase emulators for local testing:

```bash
firebase emulators:start
```

This will start:
- Functions emulator on port 5001
- Firestore emulator on port 8080
- Emulator UI on port 4000

### Deployment

Deploy to production:

```bash
firebase deploy
```

Deploy only functions:

```bash
cd functions
npm run deploy
```

## Project Structure

```
functions/
├── src/
│   ├── index.ts           # Functions entry point
│   ├── lib/
│   │   ├── firebase.ts    # Firebase initialization
│   │   ├── logger.ts      # Structured logging
│   │   └── sendEmail.ts   # Email provider integration
│   └── types/             # TypeScript type definitions
├── package.json
└── tsconfig.json
```

## Environment Variables

See `functions/.env.example` for required environment variables.

## Architecture

See `plan.md` for the complete execution plan and architecture decisions.
