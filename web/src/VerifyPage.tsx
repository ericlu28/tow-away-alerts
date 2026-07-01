import { useState, useEffect } from "react";
import { FUNCTIONS_BASE_URL } from "./config";

type PageState =
  | { kind: "loading" }
  | { kind: "success"; message: string }
  | { kind: "error"; message: string };

function Spinner() {
  return (
    <svg
      className="animate-spin size-5"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}

function CheckCircleIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      className="size-14 text-[#C0392B]"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M2.25 12c0-5.385 4.365-9.75 9.75-9.75s9.75 4.365 9.75 9.75-4.365 9.75-9.75 9.75S2.25 17.385 2.25 12zm13.36-1.814a.75.75 0 10-1.22-.872l-3.236 4.53L9.53 12.22a.75.75 0 00-1.06 1.06l2.25 2.25a.75.75 0 001.14-.094l3.75-5.25z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function XCircleIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      className="size-14 text-stone-400"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M12 2.25c-5.385 0-9.75 4.365-9.75 9.75s4.365 9.75 9.75 9.75 9.75-4.365 9.75-9.75S17.385 2.25 12 2.25zm-1.72 6.97a.75.75 0 10-1.06 1.06L10.94 12l-1.72 1.72a.75.75 0 101.06 1.06L12 13.06l1.72 1.72a.75.75 0 101.06-1.06L13.06 12l1.72-1.72a.75.75 0 10-1.06-1.06L12 10.94l-1.72-1.72z"
        clipRule="evenodd"
      />
    </svg>
  );
}

export default function VerifyPage() {
  const [state, setState] = useState<PageState>({ kind: "loading" });

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");

    if (!token) {
      setState({
        kind: "error",
        message:
          "This link appears to be broken or incomplete. Please check your email for the original verification link.",
      });
      return;
    }

    fetch(`${FUNCTIONS_BASE_URL}/verifyWatchRequest?token=${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = (await res.json()) as { message?: string; error?: string };
        if (res.ok) {
          setState({ kind: "success", message: data.message ?? "Your alert is now active." });
        } else {
          let message = data.error ?? "Verification failed. Please try again.";
          if (res.status === 404) {
            message = "This watch request no longer exists.";
          } else if (res.status === 400) {
            message = message.toLowerCase().includes("expired")
              ? "This verification link has expired. Please sign up again to get a new one."
              : "This alert can no longer be verified.";
          }
          setState({ kind: "error", message });
        }
      })
      .catch(() => {
        setState({ kind: "error", message: "Something went wrong. Please try again." });
      });
  }, []);

  return (
    <div className="min-h-screen bg-[#FAFAF7] text-[#111111] flex flex-col">
      <nav className="sticky top-0 z-10 border-b border-stone-200 bg-[#FAFAF7]">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center justify-between">
          <a href="/" className="flex flex-col">
            <span className="text-[10px] font-semibold tracking-widest uppercase text-[#C0392B]">
              San Francisco
            </span>
            <span className="font-serif text-lg font-bold text-[#111111] leading-tight">
              TowAway Alerts
            </span>
          </a>
          <a
            href="/#signup"
            className="bg-[#C0392B] text-white text-sm font-semibold px-5 py-2.5 rounded-lg hover:bg-[#A93226] transition-colors"
          >
            Get Alerted →
          </a>
        </div>
      </nav>

      <main className="flex-1 flex items-center justify-center px-6 py-20">
        <div className="w-full max-w-md">
          {state.kind === "loading" && (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center shadow-sm space-y-4">
              <div className="flex justify-center text-[#C0392B]">
                <Spinner />
              </div>
              <p className="text-[#6B6B6B] text-sm">Verifying your alert…</p>
            </div>
          )}

          {state.kind === "success" && (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center shadow-sm space-y-4">
              <div className="flex justify-center">
                <CheckCircleIcon />
              </div>
              <h1 className="text-2xl font-bold font-serif text-[#111111]">Alert activated!</h1>
              <p className="text-[#6B6B6B] leading-relaxed">
                You're all set. We'll email you each morning a tow-away permit appears near your
                address.
              </p>
              <a href="/" className="inline-block mt-2 text-sm font-medium text-[#C0392B] hover:underline">
                ← Back to TowAway Alerts
              </a>
            </div>
          )}

          {state.kind === "error" && (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center shadow-sm space-y-4">
              <div className="flex justify-center">
                <XCircleIcon />
              </div>
              <h1 className="text-2xl font-bold font-serif text-[#111111]">Verification failed</h1>
              <p className="text-[#6B6B6B] leading-relaxed">{state.message}</p>
              <a
                href="/#signup"
                className="inline-block mt-2 bg-[#C0392B] text-white text-sm font-semibold px-5 py-2.5 rounded-lg hover:bg-[#A93226] transition-colors"
              >
                Sign up again →
              </a>
            </div>
          )}
        </div>
      </main>

      <footer className="border-t border-stone-200 py-8 px-6">
        <div className="max-w-5xl mx-auto text-center">
          <p className="text-xs text-[#6B6B6B]">
            Built for San Francisco drivers. Not affiliated with the City of SF.
          </p>
        </div>
      </footer>
    </div>
  );
}
