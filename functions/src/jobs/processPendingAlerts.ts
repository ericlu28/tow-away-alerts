import { onSchedule } from "firebase-functions/v2/scheduler";
import * as admin from "firebase-admin";
import { sendEmail } from "../lib/sendEmail";
import { generateCancelToken } from "../lib/verificationToken";
import { logInfo, logError, logWarn } from "../lib/logger";
import type { Alert } from "../types/alert";
import type { WatchRequest } from "../types/watchRequest";
import type { PermitSnapshot } from "../types/permit";

// ── Constants ────────────────────────────────────────────────────────────────

// After MAX_SEND_ATTEMPTS consecutive failures the alert is permanently marked
// "failed" and will not be retried again.
const MAX_SEND_ATTEMPTS = 3;

// ── Env vars (read at module load, not inside the handler) ───────────────────

const RESEND_API_KEY = process.env.RESEND_API_KEY ?? "";
const RESEND_FROM_EMAIL = process.env.RESEND_FROM_EMAIL ?? "";
// Reuses WATCH_VERIFICATION_SECRET to sign cancel tokens — same secret, different
// token prefix ("cancel|") prevents cross-use with verification tokens.
const WATCH_VERIFICATION_SECRET = process.env.WATCH_VERIFICATION_SECRET ?? "";
const BASE_URL = process.env.BASE_URL ?? "";

// ── Types ────────────────────────────────────────────────────────────────────

export interface SendAlertOpts {
  resendApiKey: string;
  fromEmail: string;
  cancelSecret: string;
  baseUrl: string;
}

export interface ProcessAlertsSummary {
  /** Alerts given a final disposition — sent or permanently failed. Retryable
   *  failures (fewer than MAX_SEND_ATTEMPTS) are not counted here. */
  alertsProcessed: number;
  alertsSent: number;
  alertsFailed: number;
}

// ── Business logic (extracted for testability) ───────────────────────────────

/**
 * Processes all pending alerts:
 *   1. Fetches alerts where status=="pending"
 *   2. For each alert, fetches the associated watch and permit
 *   3. Skips permanently (marks "failed") if the watch no longer exists or is
 *      no longer active — the user canceled or their watch expired
 *   4. Sends the alert email via Resend and marks the alert "sent"
 *   5. On send failure, increments sendAttemptCount; after MAX_SEND_ATTEMPTS
 *      consecutive failures the alert is marked "failed"
 *
 * Alerts that fail transiently (< MAX_SEND_ATTEMPTS) are left "pending" so
 * the next scheduled run retries them automatically.
 */
export async function handleProcessPendingAlerts(
  db: FirebaseFirestore.Firestore,
  opts: SendAlertOpts
): Promise<ProcessAlertsSummary> {
  const summary: ProcessAlertsSummary = {
    alertsProcessed: 0,
    alertsSent: 0,
    alertsFailed: 0,
  };

  if (!opts.resendApiKey || !opts.fromEmail || !opts.cancelSecret || !opts.baseUrl) {
    throw new Error("processPendingAlerts: missing required configuration");
  }

  // ── Fetch pending alerts ──────────────────────────────────────────────────

  let pendingSnap: FirebaseFirestore.QuerySnapshot;
  try {
    pendingSnap = await db
      .collection("alerts")
      .where("status", "==", "pending")
      .get();
  } catch (err) {
    logError("processPendingAlerts: failed to fetch pending alerts", {
      error: String(err),
    });
    throw err;
  }

  logInfo("processPendingAlerts: alerts to process", { count: pendingSnap.size });

  // ── Process each alert ────────────────────────────────────────────────────

  for (const alertDoc of pendingSnap.docs) {
    const alert = alertDoc.data() as Alert;
    const alertRef = alertDoc.ref;

    // ── Fetch associated watch and permit in parallel ─────────────────────

    let watchSnap: FirebaseFirestore.DocumentSnapshot;
    let permitSnap: FirebaseFirestore.DocumentSnapshot;

    try {
      [watchSnap, permitSnap] = await Promise.all([
        db.collection("watchRequests").doc(alert.watchRequestId).get(),
        db.collection("permitSnapshots").doc(alert.permitSnapshotId).get(),
      ]);
    } catch (err) {
      logError("processPendingAlerts: failed to fetch watch or permit, will retry", {
        alertId: alertDoc.id,
        error: String(err),
      });
      continue; // Leave alert "pending" for retry on next run
    }

    // ── Validate watch ────────────────────────────────────────────────────

    if (!watchSnap.exists) {
      logError("processPendingAlerts: watch not found, failing alert permanently", {
        alertId: alertDoc.id,
        watchRequestId: alert.watchRequestId,
      });
      try {
        await alertRef.update({ status: "failed" });
      } catch (updateErr) {
        logError("processPendingAlerts: failed to mark alert as failed", {
          alertId: alertDoc.id,
          error: String(updateErr),
        });
      }
      summary.alertsFailed++;
      summary.alertsProcessed++;
      continue;
    }

    const watch = watchSnap.data() as WatchRequest;

    if (watch.status !== "active") {
      logWarn("processPendingAlerts: watch is no longer active, failing alert", {
        alertId: alertDoc.id,
        watchRequestId: alert.watchRequestId,
        watchStatus: watch.status,
      });
      try {
        await alertRef.update({ status: "failed" });
      } catch (updateErr) {
        logError("processPendingAlerts: failed to mark alert as failed", {
          alertId: alertDoc.id,
          error: String(updateErr),
        });
      }
      summary.alertsFailed++;
      summary.alertsProcessed++;
      continue;
    }

    // ── Validate permit ───────────────────────────────────────────────────

    if (!permitSnap.exists) {
      logError("processPendingAlerts: permit not found, failing alert permanently", {
        alertId: alertDoc.id,
        permitSnapshotId: alert.permitSnapshotId,
      });
      try {
        await alertRef.update({ status: "failed" });
      } catch (updateErr) {
        logError("processPendingAlerts: failed to mark alert as failed", {
          alertId: alertDoc.id,
          error: String(updateErr),
        });
      }
      summary.alertsFailed++;
      summary.alertsProcessed++;
      continue;
    }

    const permit = permitSnap.data() as PermitSnapshot;

    // ── Validate permit has not expired ───────────────────────────────────
    //
    // processPermitMatches checks expiry at 7:05 AM before creating alerts,
    // but short-duration permits can expire in the gap before this job runs
    // at 7:30 AM. Sending an alert for an already-closed enforcement window
    // is confusing and actionable, so we fail it permanently here.

    if (permit.endAt && new Date(permit.endAt) < new Date()) {
      logWarn("processPendingAlerts: permit has expired, failing alert permanently", {
        alertId: alertDoc.id,
        permitSnapshotId: alert.permitSnapshotId,
        endAt: permit.endAt,
      });
      try {
        await alertRef.update({ status: "failed" });
      } catch (updateErr) {
        logError("processPendingAlerts: failed to mark alert as failed", {
          alertId: alertDoc.id,
          error: String(updateErr),
        });
      }
      summary.alertsFailed++;
      summary.alertsProcessed++;
      continue;
    }

    // ── Build cancel URL ──────────────────────────────────────────────────

    const { token: cancelToken } = generateCancelToken(
      alert.watchRequestId,
      opts.cancelSecret
    );
    const cancelUrl = `${opts.baseUrl}/cancelWatchRequest?token=${encodeURIComponent(cancelToken)}`;

    // ── Send email ────────────────────────────────────────────────────────

    const attemptCount = alert.sendAttemptCount + 1;

    try {
      const messageId = await sendEmail(
        {
          to: watch.email,
          subject: buildSubject(watch),
          html: buildAlertEmailHtml(watch, permit, cancelUrl),
          text: buildAlertEmailText(watch, permit, cancelUrl),
        },
        opts.resendApiKey,
        opts.fromEmail
      );
      // Capture sentAt immediately after the email is confirmed sent, not at
      // loop start — batches of alerts can take minutes to process.
      const sentAt = new Date().toISOString();

      await alertRef.update({
        status: "sent",
        sentAt,
        providerMessageId: messageId || null,
        sendAttemptCount: attemptCount,
      });

      logInfo("processPendingAlerts: alert sent", {
        alertId: alertDoc.id,
        watchRequestId: alert.watchRequestId,
        resendId: messageId,
      });

      summary.alertsSent++;
      summary.alertsProcessed++;
    } catch (err) {
      logError("processPendingAlerts: failed to send alert email", {
        alertId: alertDoc.id,
        email: watch.email,
        attemptCount,
        error: String(err),
      });

      const finalStatus = attemptCount >= MAX_SEND_ATTEMPTS ? "failed" : "pending";

      try {
        await alertRef.update({ sendAttemptCount: attemptCount, status: finalStatus });
      } catch (updateErr) {
        logError("processPendingAlerts: failed to record send attempt", {
          alertId: alertDoc.id,
          error: String(updateErr),
        });
      }

      if (finalStatus === "failed") {
        summary.alertsFailed++;
        summary.alertsProcessed++;
      }
      // If still "pending", not counted — it will be retried on the next run
    }
  }

  logInfo("processPendingAlerts complete", { ...summary });
  return summary;
}

// ── Email templates ───────────────────────────────────────────────────────────

/** Builds the email subject line from the watch's normalized address. */
function buildSubject(watch: WatchRequest): string {
  return `Tow-away alert for ${watch.normalizedAddress}`;
}

/** Formats a human-readable location string from a permit, preferring fullText over structured fields. */
function buildPermitLocation(permit: PermitSnapshot): string {
  if (permit.fullText) return permit.fullText;
  const parts = [permit.streetName, permit.crossStreetFrom, permit.crossStreetTo].filter(
    Boolean
  );
  return parts.length > 0 ? parts.join(" – ") : "Location not available";
}

/** Formats an ISO timestamp for display in Pacific time. Returns "Not specified" for null input. */
function formatDate(isoString: string | null): string {
  if (!isoString) return "Not specified";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

/** Escapes HTML special characters so a string can be safely embedded in an HTML template. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Builds the full HTML email body for a tow-away alert, including permit details
 * and a one-click cancel link.
 */
function buildAlertEmailHtml(
  watch: WatchRequest,
  permit: PermitSnapshot,
  cancelUrl: string
): string {
  const location = buildPermitLocation(permit);
  const startFormatted = formatDate(permit.startAt);
  const endFormatted = formatDate(permit.endAt);
  const vehicleNoteRow = watch.vehicleNotes
    ? `<p style="color: #555; font-size: 0.9em; margin: 0 0 12px;">
         Your vehicle notes: <em>${escapeHtml(watch.vehicleNotes)}</em>
       </p>`
    : "";

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><title>Tow-away permit alert</title></head>
<body style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #111;">
  <h2 style="margin-top: 0;">Tow-away permit alert</h2>
  <p>A tow-away permit has been issued near your watched address:</p>
  <p style="font-weight: bold; font-size: 1.05em;">${escapeHtml(watch.normalizedAddress)}</p>
  ${vehicleNoteRow}
  <table style="border-collapse: collapse; width: 100%; margin: 16px 0;">
    <tr>
      <td style="padding: 8px; border: 1px solid #ddd; font-weight: bold; width: 40%; background: #f9f9f9;">Location</td>
      <td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(location)}</td>
    </tr>
    <tr>
      <td style="padding: 8px; border: 1px solid #ddd; font-weight: bold; background: #f9f9f9;">Starts</td>
      <td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(startFormatted)}</td>
    </tr>
    <tr>
      <td style="padding: 8px; border: 1px solid #ddd; font-weight: bold; background: #f9f9f9;">Ends</td>
      <td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(endFormatted)}</td>
    </tr>${permit.rawStatus
      ? `
    <tr>
      <td style="padding: 8px; border: 1px solid #ddd; font-weight: bold; background: #f9f9f9;">Type</td>
      <td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(permit.rawStatus)}</td>
    </tr>`
      : ""}
  </table>
  <p style="font-weight: bold;">Move your vehicle before enforcement begins to avoid being towed.</p>
  <p style="color: #888; font-size: 0.85em; border-top: 1px solid #eee; padding-top: 16px; margin-top: 24px;">
    To stop receiving alerts for this address,
    <a href="${escapeHtml(cancelUrl)}" style="color: #555;">cancel your alert</a>.
  </p>
</body>
</html>`;
}

/**
 * Builds the plain-text fallback email body for a tow-away alert, mirroring
 * the HTML version without markup.
 */
function buildAlertEmailText(
  watch: WatchRequest,
  permit: PermitSnapshot,
  cancelUrl: string
): string {
  const location = buildPermitLocation(permit);
  const lines: string[] = [
    "Tow-away permit alert",
    "",
    "A tow-away permit has been issued near your watched address:",
    watch.normalizedAddress,
  ];

  if (watch.vehicleNotes) {
    lines.push(`Your vehicle notes: ${watch.vehicleNotes}`);
  }

  lines.push(
    "",
    `Location:  ${location}`,
    `Starts:    ${formatDate(permit.startAt)}`,
    `Ends:      ${formatDate(permit.endAt)}`
  );

  if (permit.rawStatus) {
    lines.push(`Type:      ${permit.rawStatus}`);
  }

  lines.push(
    "",
    "Move your vehicle before enforcement begins to avoid being towed.",
    "",
    "---",
    "To stop receiving alerts for this address, visit:",
    cancelUrl
  );

  return lines.join("\n");
}

// ── Cloud Function export ────────────────────────────────────────────────────

export const processPendingAlerts = onSchedule(
  {
    // 7:30 AM Pacific daily — after processPermitMatches (7:05 AM) has had time to complete.
    schedule: "30 7 * * *",
    timeZone: "America/Los_Angeles",
  },
  async () => {
    if (!admin.apps.length) {
      admin.initializeApp();
    }
    try {
      await handleProcessPendingAlerts(admin.firestore(), {
        resendApiKey: RESEND_API_KEY,
        fromEmail: RESEND_FROM_EMAIL,
        cancelSecret: WATCH_VERIFICATION_SECRET,
        baseUrl: BASE_URL,
      });
    } catch (err) {
      logError("Unexpected error in processPendingAlerts", { error: String(err) });
      throw err;
    }
  }
);
