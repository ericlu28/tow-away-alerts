import * as crypto from "crypto";

// How long a verification link remains valid after issuance
const VERIFICATION_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours

// Cancel tokens must outlive the watch itself (30 days) so the user can always
// cancel from an alert email. 32 days gives a comfortable margin.
const CANCEL_TOKEN_TTL_MS = 32 * 24 * 60 * 60 * 1000; // 32 days

export interface VerificationPayload {
  watchRequestId: string;
  expiresAt: string; // ISO 8601
}

export interface CancelPayload {
  watchRequestId: string;
  expiresAt: string; // ISO 8601
}

/**
 * Generates a signed verification token for a watch request.
 *
 * Token format: base64url(payload) + "." + HMAC-SHA256(payload, secret)
 * The payload encodes the watchRequestId and expiry timestamp separated by "|".
 *
 * Using HMAC rather than a random opaque token means we can verify the token
 * without a database read — the signature proves the server issued it and the
 * payload tells us which watch request to activate.
 */
export function generateVerificationToken(
  watchRequestId: string,
  secret: string
): { token: string; expiresAt: string } {
  const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS).toISOString();
  // Payload uses "|" as delimiter. Firestore auto-IDs never contain "|", but
  // if the ID generation strategy ever changes this assumption must be revisited.
  const payload = `${watchRequestId}|${expiresAt}`;
  const payloadB64 = Buffer.from(payload).toString("base64url");
  const hmac = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return { token: `${payloadB64}.${hmac}`, expiresAt };
}

/**
 * Verifies a signed token and returns the decoded payload if valid, null otherwise.
 *
 * Fails fast on: malformed format, HMAC mismatch (wrong secret or tampered payload),
 * and expired tokens. Uses timingSafeEqual to prevent timing-based HMAC oracle attacks.
 */
export function verifyVerificationToken(
  token: string,
  secret: string
): VerificationPayload | null {
  const dotIndex = token.indexOf(".");
  if (dotIndex === -1) return null;

  const payloadB64 = token.slice(0, dotIndex);
  const receivedHmac = token.slice(dotIndex + 1);

  // Buffer.from with "base64url" never throws — invalid characters are silently
  // ignored. The HMAC check below catches any garbage payload regardless.
  const payload = Buffer.from(payloadB64, "base64url").toString("utf8");

  const expectedHmac = crypto.createHmac("sha256", secret).update(payload).digest("hex");

  // Compare the hex strings as UTF-8 bytes rather than decoding them first.
  // Buffer.from(hex, "hex") silently drops non-hex characters, which can produce
  // a shorter-than-expected buffer and make the length check the sole gatekeeper.
  // Comparing UTF-8 directly avoids that silent truncation.
  // Both sides must be the same length; HMAC-SHA256 is always 64 hex characters.
  if (receivedHmac.length !== expectedHmac.length) return null;
  if (
    !crypto.timingSafeEqual(
      Buffer.from(expectedHmac, "utf8"),
      Buffer.from(receivedHmac, "utf8")
    )
  )
    return null;

  const pipeIndex = payload.indexOf("|");
  if (pipeIndex === -1) return null;

  const watchRequestId = payload.slice(0, pipeIndex);
  const expiresAt = payload.slice(pipeIndex + 1);
  if (!watchRequestId || !expiresAt) return null;
  const expiryMs = new Date(expiresAt).getTime();
  if (isNaN(expiryMs) || expiryMs <= Date.now()) return null; // invalid or expired

  return { watchRequestId, expiresAt };
}

/**
 * Generates a signed cancel token for a watch request.
 *
 * Uses the same HMAC approach as verification tokens, but the payload is
 * prefixed with "cancel|" so a cancel token cannot be used to verify a watch
 * and vice versa.
 */
export function generateCancelToken(
  watchRequestId: string,
  secret: string
): { token: string; expiresAt: string } {
  const expiresAt = new Date(Date.now() + CANCEL_TOKEN_TTL_MS).toISOString();
  // "cancel|" prefix ensures this token is rejected by verifyVerificationToken
  const payload = `cancel|${watchRequestId}|${expiresAt}`;
  const payloadB64 = Buffer.from(payload).toString("base64url");
  const hmac = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return { token: `${payloadB64}.${hmac}`, expiresAt };
}

/**
 * Verifies a signed cancel token and returns the decoded payload if valid, null otherwise.
 */
export function verifyCancelToken(
  token: string,
  secret: string
): CancelPayload | null {
  const dotIndex = token.indexOf(".");
  if (dotIndex === -1) return null;

  const payloadB64 = token.slice(0, dotIndex);
  const receivedHmac = token.slice(dotIndex + 1);

  const payload = Buffer.from(payloadB64, "base64url").toString("utf8");

  const expectedHmac = crypto.createHmac("sha256", secret).update(payload).digest("hex");

  if (receivedHmac.length !== expectedHmac.length) return null;
  if (
    !crypto.timingSafeEqual(
      Buffer.from(expectedHmac, "utf8"),
      Buffer.from(receivedHmac, "utf8")
    )
  )
    return null;

  const parts = payload.split("|");
  if (parts.length !== 3 || parts[0] !== "cancel") return null;

  const [, watchRequestId, expiresAt] = parts;
  if (!watchRequestId || !expiresAt) return null;

  const expiryMs = new Date(expiresAt).getTime();
  if (isNaN(expiryMs) || expiryMs <= Date.now()) return null;

  return { watchRequestId, expiresAt };
}
