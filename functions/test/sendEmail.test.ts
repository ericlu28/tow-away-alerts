import { sendEmail } from "../src/lib/sendEmail";

const API_KEY = "re_test_key";
const FROM = "alerts@example.com";
const OPTIONS = {
  to: "user@example.com",
  subject: "Verify your tow-away alert",
  html: "<p>Click to verify</p>",
  text: "Click to verify",
};

function makeResendResponse(overrides: {
  ok: boolean;
  status?: number;
  statusText?: string;
  body?: unknown;
}) {
  return {
    ok: overrides.ok,
    status: overrides.status ?? (overrides.ok ? 200 : 400),
    statusText: overrides.statusText ?? (overrides.ok ? "OK" : "Bad Request"),
    json: () => Promise.resolve(overrides.body),
  } as unknown as Response;
}

describe("sendEmail", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("resolves with the Resend message id on a successful send", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      makeResendResponse({ ok: true, body: { id: "abc-123" } })
    );

    await expect(sendEmail(OPTIONS, API_KEY, FROM)).resolves.toBe("abc-123");
  });

  it("resolves with an empty string when the success response body is missing the id field", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      makeResendResponse({ ok: true, body: {} })
    );

    // A missing id should not crash the function; callers treat "" the same as null
    await expect(sendEmail(OPTIONS, API_KEY, FROM)).resolves.toBe("");
  });

  it("sends a POST to the Resend API with correct headers and body", async () => {
    const fetchSpy = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        makeResendResponse({ ok: true, body: { id: "abc-123" } })
      );

    await sendEmail(OPTIONS, API_KEY, FROM);

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(
      `Bearer ${API_KEY}`
    );
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json"
    );

    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      from: FROM,
      to: [OPTIONS.to],
      subject: OPTIONS.subject,
      html: OPTIONS.html,
      text: OPTIONS.text,
    });
  });

  it("throws with the Resend error message on a non-OK response", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      makeResendResponse({
        ok: false,
        status: 422,
        body: {
          name: "validation_error",
          message: "Invalid email address",
          statusCode: 422,
        },
      })
    );

    await expect(sendEmail(OPTIONS, API_KEY, FROM)).rejects.toThrow(
      "Invalid email address"
    );
  });

  it("throws on a non-OK response even when the body is not valid JSON", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 503,
      statusText: "Service Unavailable",
      json: () => Promise.reject(new Error("not json")),
    } as unknown as Response);

    await expect(sendEmail(OPTIONS, API_KEY, FROM)).rejects.toThrow(
      "Resend request failed: 503 Service Unavailable"
    );
  });

  it("re-throws on a network error", async () => {
    jest
      .spyOn(global, "fetch")
      .mockRejectedValueOnce(new Error("Network failure"));

    await expect(sendEmail(OPTIONS, API_KEY, FROM)).rejects.toThrow(
      "Network failure"
    );
  });
});
