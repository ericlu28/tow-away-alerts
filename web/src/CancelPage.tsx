import { useState } from "react";
import { FUNCTIONS_BASE_URL } from "./config";

type PageState =
  | { kind: "confirm" }
  | { kind: "loading" }
  | { kind: "success" }
  | { kind: "error"; message: string };

function Spinner() {
  return (
    <svg
      className="animate-spin size-4"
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
      className="size-14 text-stone-400"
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

export default function CancelPage() {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";

  const [state, setState] = useState<PageState>(
    token
      ? { kind: "confirm" }
      : {
          kind: "error",
          message:
            "This link appears to be broken or incomplete. Please check your email for the original cancellation link.",
        }
  );

  async function handleCancel() {
    setState({ kind: "loading" });

    try {
      const res = await fetch(
        `${FUNCTIONS_BASE_URL}/cancelWatchRequest?token=${encodeURIComponent(token)}`
      );
      const data = (await res.json()) as { message?: string; error?: string };
      if (res.ok) {
        setState({ kind: "success" });
      } else {
        let message = data.error ?? "Cancellation failed. Please try again.";
        if (res.status === 404) {
          message = "This watch request no longer exists.";
        } else if (res.status === 400) {
          message = message.toLowerCase().includes("expired")
            ? "This watch has already expired — no more alerts will be sent."
            : "This cancellation link has expired or is no longer valid.";
        }
        setState({ kind: "error", message });
      }
    } catch {
      setState({ kind: "error", message: "Something went wrong. Please try again." });
    }
  }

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
          {state.kind === "confirm" && (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center shadow-sm space-y-5">
              <h1 className="text-2xl font-bold font-serif text-[#111111]">Cancel your alert</h1>
              <p className="text-[#6B6B6B] leading-relaxed">
                You'll stop receiving tow-away alerts for this address. You can always set up a new
                alert at any time.
              </p>
              <div className="pt-2 space-y-3">
                <button
                  onClick={handleCancel}
                  className="w-full bg-[#111111] text-white hover:bg-[#333333] font-semibold rounded-lg px-6 py-3.5 text-sm transition-colors"
                >
                  Yes, cancel my alert
                </button>
                <a
                  href="/"
                  className="block text-sm font-medium text-[#6B6B6B] hover:text-[#111111] transition-colors"
                >
                  No, keep my alert
                </a>
              </div>
            </div>
          )}

          {state.kind === "loading" && (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center shadow-sm space-y-4">
              <div className="flex justify-center text-[#C0392B]">
                <Spinner />
              </div>
              <p className="text-[#6B6B6B] text-sm">Canceling your alert…</p>
            </div>
          )}

          {state.kind === "success" && (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center shadow-sm space-y-4">
              <div className="flex justify-center">
                <CheckCircleIcon />
              </div>
              <h1 className="text-2xl font-bold font-serif text-[#111111]">Alert canceled</h1>
              <p className="text-[#6B6B6B] leading-relaxed">
                You won't receive any more tow-away alerts for this address.
              </p>
              <a
                href="/#signup"
                className="inline-block mt-2 bg-[#C0392B] text-white text-sm font-semibold px-5 py-2.5 rounded-lg hover:bg-[#A93226] transition-colors"
              >
                Set up a new alert →
              </a>
            </div>
          )}

          {state.kind === "error" && (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center shadow-sm space-y-4">
              <div className="flex justify-center">
                <XCircleIcon />
              </div>
              <h1 className="text-2xl font-bold font-serif text-[#111111]">Something went wrong</h1>
              <p className="text-[#6B6B6B] leading-relaxed">{state.message}</p>
              <a
                href="/"
                className="inline-block mt-2 text-sm font-medium text-[#C0392B] hover:underline"
              >
                ← Back to TowAway Alerts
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
