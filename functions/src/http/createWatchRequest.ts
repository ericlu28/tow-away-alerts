import { onRequest } from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import { geocodeAddress } from "../lib/geocode";
import { sendEmail } from "../lib/sendEmail";
import { encodeGeohash } from "../lib/geohash";
import { generateVerificationToken, generateCancelToken } from "../lib/verificationToken";
import { logInfo, logError } from "../lib/logger";
import type { WatchRequest } from "../types/watchRequest";

// ── Env vars (read at module load, not inside the handler) ──────────────────

const MAPBOX_TOKEN = process.env.MAPBOX_TOKEN ?? "";
const RESEND_API_KEY = process.env.RESEND_API_KEY ?? "";
const RESEND_FROM_EMAIL = process.env.RESEND_FROM_EMAIL ?? "";
const WATCH_VERIFICATION_SECRET = process.env.WATCH_VERIFICATION_SECRET ?? "";
// BASE_URL is the frontend root URL used to build verification links, e.g.
// "https://tow-away-alerts.web.app"
const BASE_URL = process.env.BASE_URL ?? "";

// ── Constants ────────────────────────────────────────────────────────────────

const DEFAULT_RADIUS_METERS = 100;

// Simple email format check (covers all practical cases)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Types ────────────────────────────────────────────────────────────────────

export interface CreateWatchRequestBody {
  address: string;
  email: string;
  vehicleNotes?: string;
}

export interface CreateWatchOpts {
  mapboxToken: string;
  resendApiKey: string;
  fromEmail: string;
  verificationSecret: string;
  baseUrl: string;
}

// ── Business logic (extracted for testability) ───────────────────────────────

/**
 * Validates input, geocodes the address, writes an unverified watch request to
 * Firestore, and sends a verification email. If the email send fails the
 * Firestore document is deleted (best-effort rollback) before returning 500.
 */
export async function handleCreateWatchRequest(
  db: FirebaseFirestore.Firestore,
  body: unknown,
  opts: CreateWatchOpts
): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  // ── Configuration guard ───────────────────────────────────────────────────

  if (!opts.verificationSecret) {
    logError("createWatchRequest: WATCH_VERIFICATION_SECRET is not set");
    return { statusCode: 500, body: { error: "Service is not properly configured" } };
  }

  // ── Input validation ──────────────────────────────────────────────────────

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { statusCode: 400, body: { error: "Request body must be a JSON object" } };
  }

  const { address, email, vehicleNotes } = body as Partial<CreateWatchRequestBody>;

  if (!address || typeof address !== "string" || address.trim().length === 0) {
    return { statusCode: 400, body: { error: "address is required" } };
  }
  if (!email || typeof email !== "string" || !EMAIL_RE.test(email.trim())) {
    return { statusCode: 400, body: { error: "A valid email address is required" } };
  }

  const trimmedAddress = address.trim();
  const normalizedEmail = email.trim().toLowerCase();

  // ── Geocode ───────────────────────────────────────────────────────────────

  const geocodeResult = await geocodeAddress(trimmedAddress, opts.mapboxToken);
  if (!geocodeResult) {
    return {
      statusCode: 422,
      body: {
        error:
          "Address could not be located. Please provide a specific San Francisco street address.",
      },
    };
  }

  // ── Build Firestore document ──────────────────────────────────────────────

  const now = new Date().toISOString();
  const geohash = encodeGeohash(geocodeResult.lat, geocodeResult.lng);
  const docRef = db.collection("watchRequests").doc();
  const watchRequestId = docRef.id;

  const { token, expiresAt } = generateVerificationToken(
    watchRequestId,
    opts.verificationSecret
  );

  // Cancel token lets the user opt out straight from the verification email —
  // e.g. they signed up but no longer need the watch before any alert fires.
  // An unverified watch is cancelable, so this link works immediately. The
  // 32-day cancel TTL outlives the 30-day watch, so it stays valid for its life.
  const { token: cancelToken } = generateCancelToken(
    watchRequestId,
    opts.verificationSecret
  );

  const watchData: WatchRequest = {
    email: normalizedEmail,
    addressInput: trimmedAddress,
    normalizedAddress: geocodeResult.normalizedAddress,
    latitude: geocodeResult.lat,
    longitude: geocodeResult.lng,
    geohash,
    radiusMeters: DEFAULT_RADIUS_METERS,
    vehicleNotes: typeof vehicleNotes === "string" ? vehicleNotes.trim() || null : null,
    status: "unverified",
    emailVerifiedAt: null,
    createdAt: now,
    updatedAt: now,
    expiresAt: null,
  };

  // ── Write and send — roll back on email failure ───────────────────────────

  let docWritten = false;
  try {
    await docRef.set(watchData);
    docWritten = true;

    const verifyUrl = `${opts.baseUrl}/verify?token=${encodeURIComponent(token)}`;
    const cancelUrl = `${opts.baseUrl}/cancel?token=${encodeURIComponent(cancelToken)}`;

    await sendEmail(
      {
        to: normalizedEmail,
        subject: `Verify your tow-away alert for ${geocodeResult.normalizedAddress}`,
        html: buildVerificationEmailHtml(
          geocodeResult.normalizedAddress,
          verifyUrl,
          cancelUrl,
          expiresAt
        ),
        text: buildVerificationEmailText(
          geocodeResult.normalizedAddress,
          verifyUrl,
          cancelUrl,
          expiresAt
        ),
      },
      opts.resendApiKey,
      opts.fromEmail
    );

    logInfo("Watch request created", {
      watchRequestId,
      email: normalizedEmail,
      normalizedAddress: geocodeResult.normalizedAddress,
    });

    return {
      statusCode: 201,
      body: { watchRequestId, message: "Check your email to verify" },
    };
  } catch (err) {
    logError("createWatchRequest failed", {
      watchRequestId,
      error: String(err),
      docWritten,
    });

    if (docWritten) {
      try {
        await docRef.delete();
      } catch (deleteErr) {
        logError("Failed to roll back watch request document", {
          watchRequestId,
          error: String(deleteErr),
        });
      }
    }

    return {
      statusCode: 500,
      body: { error: "Failed to create watch request. Please try again." },
    };
  }
}

// ── Email templates ──────────────────────────────────────────────────────────

function buildVerificationEmailHtml(
  normalizedAddress: string,
  verifyUrl: string,
  cancelUrl: string,
  expiresAt: string
): string {
  const expiry = formatExpiry(expiresAt);
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><title>Verify your tow-away alert</title></head>
<body style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #111;">
  <h2 style="margin-top: 0;">Verify your tow-away alert</h2>
  <p>You requested a tow-risk alert for:</p>
  <p style="font-weight: bold; font-size: 1.05em;">${escapeHtml(normalizedAddress)}</p>
  <p>Click the button below to confirm your email and activate your alert.
     This link expires on <strong>${escapeHtml(expiry)}</strong>.</p>
  <p>
    <a href="${escapeHtml(verifyUrl)}"
       style="display: inline-block; background: #1a56db; color: #fff;
              padding: 12px 24px; border-radius: 6px; text-decoration: none;
              font-weight: bold;">
      Verify my alert
    </a>
  </p>
  <p style="color: #555; font-size: 0.9em;">
    If the button doesn't work, paste this URL into your browser:<br />
    <a href="${escapeHtml(verifyUrl)}" style="color: #1a56db; word-break: break-all;">
      ${escapeHtml(verifyUrl)}
    </a>
  </p>
  <p style="color: #888; font-size: 0.85em; border-top: 1px solid #eee; padding-top: 16px; margin-top: 24px;">
    Didn't mean to sign up, or no longer need this alert?
    <a href="${escapeHtml(cancelUrl)}" style="color: #888;">Cancel this alert</a>.
  </p>
</body>
</html>`;
}

function buildVerificationEmailText(
  normalizedAddress: string,
  verifyUrl: string,
  cancelUrl: string,
  expiresAt: string
): string {
  return `Verify your tow-away alert

You requested a tow-risk alert for: ${normalizedAddress}

Click the link below to confirm your email and activate your alert.
This link expires on ${formatExpiry(expiresAt)}.

${verifyUrl}

Didn't mean to sign up, or no longer need this alert? Cancel it here:
${cancelUrl}`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatExpiry(expiresAt: string): string {
  // UTC display avoids relying on timezone data in serverless
  return new Date(expiresAt).toUTCString();
}

// ── Cloud Function export ────────────────────────────────────────────────────

export const createWatchRequest = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  if (!admin.apps.length) {
    admin.initializeApp();
  }

  try {
    const result = await handleCreateWatchRequest(admin.firestore(), req.body, {
      mapboxToken: MAPBOX_TOKEN,
      resendApiKey: RESEND_API_KEY,
      fromEmail: RESEND_FROM_EMAIL,
      verificationSecret: WATCH_VERIFICATION_SECRET,
      baseUrl: BASE_URL,
    });
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    logError("Unexpected error in createWatchRequest", { error: String(err) });
    res.status(500).json({ error: "An unexpected error occurred. Please try again." });
  }
});
