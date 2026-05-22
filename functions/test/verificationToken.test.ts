import * as crypto from "crypto";
import {
  generateVerificationToken,
  verifyVerificationToken,
} from "../src/lib/verificationToken";

const SECRET = "test-verification-secret";
const WATCH_ID = "abc123watchRequest";

describe("generateVerificationToken / verifyVerificationToken", () => {
  it("round-trips: verify returns the original watchRequestId and expiresAt", () => {
    const { token, expiresAt } = generateVerificationToken(WATCH_ID, SECRET);
    const payload = verifyVerificationToken(token, SECRET);

    expect(payload).not.toBeNull();
    expect(payload!.watchRequestId).toBe(WATCH_ID);
    expect(payload!.expiresAt).toBe(expiresAt);
  });

  it("expiresAt is approximately 48 hours in the future", () => {
    const before = Date.now();
    const { expiresAt } = generateVerificationToken(WATCH_ID, SECRET);
    const after = Date.now();

    const expiryMs = new Date(expiresAt).getTime();
    const fortyEightHours = 48 * 60 * 60 * 1000;

    expect(expiryMs).toBeGreaterThanOrEqual(before + fortyEightHours);
    expect(expiryMs).toBeLessThanOrEqual(after + fortyEightHours);
  });

  it("returns null for a tampered payload", () => {
    const { token } = generateVerificationToken(WATCH_ID, SECRET);
    const dotIdx = token.lastIndexOf(".");
    // Replace the payload portion with garbage while keeping the (now invalid) signature
    const tamperedToken = Buffer.from("tampered|2099-01-01T00:00:00.000Z")
      .toString("base64url")
      .concat(token.slice(dotIdx));

    expect(verifyVerificationToken(tamperedToken, SECRET)).toBeNull();
  });

  it("returns null for a wrong secret", () => {
    const { token } = generateVerificationToken(WATCH_ID, SECRET);
    expect(verifyVerificationToken(token, "wrong-secret")).toBeNull();
  });

  it("returns null for an expired token", () => {
    // Craft a valid but already-expired token by computing the HMAC ourselves
    const pastExpiry = new Date(Date.now() - 1000).toISOString();
    const payload = `${WATCH_ID}|${pastExpiry}`;
    const payloadB64 = Buffer.from(payload).toString("base64url");
    const hmac = crypto.createHmac("sha256", SECRET).update(payload).digest("hex");
    const expiredToken = `${payloadB64}.${hmac}`;

    expect(verifyVerificationToken(expiredToken, SECRET)).toBeNull();
  });

  it("returns null for a token without a dot separator", () => {
    expect(verifyVerificationToken("nodotsinhere", SECRET)).toBeNull();
  });

  it("returns null for an empty string", () => {
    expect(verifyVerificationToken("", SECRET)).toBeNull();
  });

  it("returns null for a token with a valid signature but non-date expiresAt", () => {
    // new Date("garbage") is Invalid Date; Invalid Date <= new Date() is false (NaN comparison),
    // so without an explicit isNaN guard the token would incorrectly verify as valid.
    const badExpiry = "not-a-real-date";
    const payload = `${WATCH_ID}|${badExpiry}`;
    const payloadB64 = Buffer.from(payload).toString("base64url");
    const hmac = crypto.createHmac("sha256", SECRET).update(payload).digest("hex");
    const badToken = `${payloadB64}.${hmac}`;

    expect(verifyVerificationToken(badToken, SECRET)).toBeNull();
  });

  it("returns null for a token with a valid signature but malformed payload", () => {
    // Payload with no pipe character — can't be split into watchRequestId + expiresAt
    const badPayload = "nopipecharacterhere";
    const payloadB64 = Buffer.from(badPayload).toString("base64url");
    const hmac = crypto.createHmac("sha256", SECRET).update(badPayload).digest("hex");
    const badToken = `${payloadB64}.${hmac}`;

    expect(verifyVerificationToken(badToken, SECRET)).toBeNull();
  });
});
