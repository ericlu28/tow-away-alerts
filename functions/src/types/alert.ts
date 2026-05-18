export type AlertStatus = "pending" | "sending" | "sent" | "failed";
export type MatchConfidence = "high" | "medium";

export interface Alert {
  watchRequestId: string;
  permitSnapshotId: string;
  matchConfidence: MatchConfidence;
  reason: string;
  status: AlertStatus;
  createdAt: string;
  sendAttemptCount: number;
  sentAt: string | null;
  providerMessageId: string | null;
  deliveryStatus: string | null;
}
