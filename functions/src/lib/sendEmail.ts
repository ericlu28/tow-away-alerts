import { logInfo, logError } from "./logger";

const RESEND_API_URL = "https://api.resend.com/emails";

export interface SendEmailOptions {
  to: string;
  subject: string;
  html: string;
  /** Plain-text fallback. Always provide one — HTML-only emails hurt deliverability. */
  text: string;
}

interface ResendSuccessResponse {
  id: string;
}

interface ResendErrorResponse {
  name: string;
  message: string;
  statusCode: number;
}

/**
 * Sends a transactional email via the Resend API.
 * Returns the Resend message ID on success (empty string if the API omits it).
 * Throws on network error or non-OK HTTP response; callers decide how to handle failures.
 */
export async function sendEmail(
  options: SendEmailOptions,
  apiKey: string,
  fromEmail: string
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [options.to],
        subject: options.subject,
        html: options.html,
        text: options.text,
      }),
    });
  } catch (err) {
    logError("Resend network error", { to: options.to, error: String(err) });
    throw err;
  }

  if (!response.ok) {
    let errorMessage = `Resend request failed: ${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as Partial<ResendErrorResponse>;
      if (body.message) {
        errorMessage = `Resend error: ${body.message} (${body.name}, ${body.statusCode})`;
      }
    } catch {
      // Not parseable JSON — fall back to the status-line message above
    }
    logError("Resend request failed", {
      to: options.to,
      status: response.status,
      errorMessage,
    });
    throw new Error(errorMessage);
  }

  const data = (await response.json()) as Partial<ResendSuccessResponse>;
  const id = data.id ?? "";
  logInfo("Email sent", { to: options.to, subject: options.subject, resendId: id });
  return id;
}
