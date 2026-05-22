import { useState, useRef } from "react";
import { AddressAutofill } from "@mapbox/search-js-react";

const FUNCTIONS_BASE_URL =
  import.meta.env.VITE_FUNCTIONS_BASE_URL ??
  "https://us-central1-tow-away-alerts.cloudfunctions.net";

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN ?? "";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Types ────────────────────────────────────────────────────────────────────

interface FormState {
  email: string;
}

interface SuccessState {
  email: string;
  address: string;
}

// ── Small components ─────────────────────────────────────────────────────────

function Spinner() {
  return (
    <svg
      className="animate-spin h-4 w-4"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      className="w-14 h-14 text-[#C0392B]"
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

function SuccessCard({ email, address }: SuccessState) {
  return (
    <div className="bg-white border border-stone-200 rounded-2xl p-8 text-center space-y-4 shadow-sm">
      <div className="flex justify-center">
        <CheckIcon />
      </div>
      <h2 className="text-2xl font-bold font-serif text-[#111111]">
        Check your inbox!
      </h2>
      <p className="text-[#6B6B6B] leading-relaxed">
        We sent a verification link to{" "}
        <span className="text-[#C0392B] font-medium">{email}</span>. Click it
        to activate your alert for{" "}
        <span className="text-[#C0392B] font-medium">{address}</span>.
      </p>
      <p className="text-[#6B6B6B] text-sm">
        Didn&apos;t get it? Check your spam folder.
      </p>
    </div>
  );
}

// ── Main app ─────────────────────────────────────────────────────────────────

export default function App() {
  const [form, setForm] = useState<FormState>({ email: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<SuccessState | null>(null);

  // Address is uncontrolled so Mapbox can write to it freely.
  // selectedFullAddress holds the full formatted address when a suggestion is picked.
  const addressInputRef = useRef<HTMLInputElement>(null);
  const selectedFullAddress = useRef<string>("");

  function handleEmailChange(e: React.ChangeEvent<HTMLInputElement>) {
    setForm({ email: e.target.value });
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    // Prefer the full address from the Mapbox suggestion; fall back to raw typed value.
    const address = (selectedFullAddress.current || addressInputRef.current?.value || "").trim();

    if (!address) {
      setError("Please enter the address where your car is parked.");
      return;
    }
    if (!EMAIL_RE.test(form.email.trim())) {
      setError("Please enter a valid email address.");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch(`${FUNCTIONS_BASE_URL}/createWatchRequest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, email: form.email }),
      });

      if (!res.ok) {
        let message = `Request failed (${res.status})`;
        try {
          const data = (await res.json()) as { error?: string };
          if (data.error) message = data.error;
        } catch {
          // ignore parse errors
        }
        setError(message);
        return;
      }

      setSuccess({ email: form.email, address });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAFAF7] text-[#111111] flex flex-col">

      {/* ── Navbar ──────────────────────────────────────────────────────── */}
      <nav className="sticky top-0 z-10 border-b border-stone-200 bg-[#FAFAF7]">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex flex-col">
            <span className="text-[10px] font-semibold tracking-widest uppercase text-[#C0392B]">
              San Francisco
            </span>
            <span className="font-serif text-lg font-bold text-[#111111] leading-tight">
              TowAway Alerts
            </span>
          </div>
          <a
            href="#signup"
            className="bg-[#C0392B] text-white text-sm font-semibold px-5 py-2.5 rounded-lg hover:bg-[#A93226] transition-colors"
          >
            Get Alerted →
          </a>
        </div>
      </nav>

      <main className="flex-1">

        {/* ── Hero ────────────────────────────────────────────────────────── */}
        <section className="max-w-5xl mx-auto px-6 py-20">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-16 items-center">

            {/* Left: text */}
            <div className="space-y-8">
              {/* Headline */}
              <h1 className="font-serif text-4xl sm:text-5xl font-bold leading-tight text-[#111111]">
                Don&apos;t let SF&apos;s{" "}
                <span className="text-[#C0392B] whitespace-nowrap">72-hour rule</span>{" "}
                catch you off guard.
              </h1>

              {/* Body copy */}
              <p className="text-base text-[#6B6B6B] leading-relaxed">
                San Francisco can legally post a tow-away zone with just 72
                hours notice. If your car is parked there and you&apos;re traveling on
                vacation or simply not paying attention, it&apos;s
                gone. 
                <br />
                <br />
                We watch the city&apos;s{" "}
                <a
                  href="https://www.sfmta.com/permits/temporary-signage"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#111111] underline underline-offset-2 decoration-stone-400 hover:decoration-[#C0392B] transition-colors"
                >
                  permit database
                </a>{" "}
                and email you before it happens.
              </p>

              {/* CTAs */}
              <div className="flex items-center gap-5 pt-2">
                <a
                  href="#signup"
                  className="bg-[#111111] text-white font-semibold rounded-lg px-6 py-3 text-sm hover:bg-[#333333] transition-colors"
                >
                  Get Alerted →
                </a>
                <a
                  href="#how-it-works"
                  className="text-sm font-medium text-[#6B6B6B] hover:text-[#111111] transition-colors"
                >
                  How it works ↓
                </a>
              </div>
            </div>

            {/* Right: sign photo */}
            <div className="hidden lg:block">
              <div className="aspect-[4/3] rounded-2xl overflow-hidden">
                <img
                  src="/tow-away-street-sign.jpg"
                  alt="SFMTA temporary tow-away zone signs posted along Spear Street, San Francisco"
                  className="w-full h-full object-cover object-center"
                />
              </div>
              <p className="text-xs text-stone-400 mt-2 text-right">
                Photo:{" "}
                <a
                  href="https://www.sfmta.com/permits/temporary-signage"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-stone-600 transition-colors"
                >
                  SFMTA
                </a>
              </p>
            </div>

          </div>

        </section>

        {/* ── Stats row ───────────────────────────────────────────────────── */}
        <section className="border-y border-stone-200 bg-white">
          <div className="max-w-5xl mx-auto px-6 py-10 grid grid-cols-3 divide-x divide-stone-200">
            <div className="px-8 space-y-1 text-center">
              <p className="text-4xl font-serif font-bold text-[#111111]">72 hrs</p>
              <p className="text-sm text-[#6B6B6B]">
                The minimum notice SF must give before a permitted tow-away
              </p>
            </div>
            <div className="px-8 space-y-1 text-center">
              <p className="text-4xl font-serif font-bold text-[#111111]">6 AM</p>
              <p className="text-sm text-[#6B6B6B]">
                When we scan the city permit database each morning
              </p>
            </div>
            <div className="px-8 space-y-1 text-center">
              <p className="text-4xl font-serif font-bold text-[#111111]">Free</p>
              <p className="text-sm text-[#6B6B6B]">
                All we need is an address and an email. Nothing else.
              </p>
            </div>
          </div>
        </section>

        {/* ── How it works ────────────────────────────────────────────────── */}
        <section
          id="how-it-works"
          className="max-w-5xl mx-auto px-6 py-16 space-y-10 scroll-mt-16"
        >
          <h2 className="text-2xl font-serif font-bold text-[#111111]">
            How it works
          </h2>

          <div className="grid grid-cols-3 gap-6">
            {/* Step 1 */}
            <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-3">
              <span className="text-5xl font-serif font-bold text-stone-200 leading-none select-none block">
                1
              </span>
              <p className="text-base font-serif font-bold text-[#111111]">
                Enter your parking address
              </p>
              <p className="text-sm text-[#6B6B6B] leading-relaxed">
                We monitor a 100-meter radius around your address for newly posted tow-away permits.
              </p>
            </div>

            {/* Step 2 */}
            <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-3">
              <span className="text-5xl font-serif font-bold text-stone-200 leading-none select-none block">
                2
              </span>
              <p className="text-base font-serif font-bold text-[#111111]">
                Verify your email
              </p>
              <p className="text-sm text-[#6B6B6B] leading-relaxed">
                Click the link we send you to confirm your address and activate the alert.
              </p>
            </div>

            {/* Step 3 */}
            <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-3">
              <span className="text-5xl font-serif font-bold text-stone-200 leading-none select-none block">
                3
              </span>
              <p className="text-base font-serif font-bold text-[#111111]">
                Get alerted before it takes effect
              </p>
              <p className="text-sm text-[#6B6B6B] leading-relaxed">
                Each morning we scan for new permits and email you if one is posted near your car.
              </p>
            </div>
          </div>
        </section>

        {/* ── Sign-up form ────────────────────────────────────────────────── */}
        <section
          id="signup"
          className="max-w-5xl mx-auto px-6 py-16 scroll-mt-16"
        >
          <p className="text-xs font-semibold tracking-widest uppercase text-[#6B6B6B] mb-6">
            Set up your alert
          </p>

          <div className="bg-white rounded-2xl border border-stone-200 shadow-sm p-8 space-y-6">
            <div>
              <h2 className="text-xl font-serif font-bold text-[#111111]">
                Protect your parking spot
              </h2>
              <p className="text-[#6B6B6B] text-sm mt-1">
                Takes 30 seconds. No account needed.
              </p>
            </div>

            {success ? (
              <SuccessCard email={success.email} address={success.address} />
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5" noValidate>
                {/* Address */}
                <div>
                  <label
                    htmlFor="address"
                    className="block text-sm font-serif font-semibold text-[#111111] mb-1.5"
                  >
                    Where is your car parked?
                  </label>
                  <AddressAutofill
                    accessToken={MAPBOX_TOKEN}
                    options={{
                      country: "us",
                      proximity: { lng: -122.4194, lat: 37.7749 },
                    }}
                    theme={{
                      variables: {
                        colorPrimary: "#C0392B",
                        colorBackground: "#ffffff",
                        colorText: "#111111",
                        colorSecondary: "#6B6B6B",
                        border: "1px solid #d6d3d1",
                        borderRadius: "8px",
                        fontFamily: "Inter, sans-serif",
                        fontWeight: "400",
                        boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
                      },
                    }}
                    onRetrieve={(res) => {
                      const full = res.features[0]?.properties?.full_address ?? "";
                      if (full) {
                        selectedFullAddress.current = full;
                        // onRetrieve fires before Mapbox fills the input with address_line1.
                        // Defer so our full address overwrites it after Mapbox is done.
                        setTimeout(() => {
                          if (addressInputRef.current) {
                            addressInputRef.current.value = full;
                          }
                        }, 0);
                        setError(null);
                      }
                    }}
                  >
                    <input
                      ref={addressInputRef}
                      id="address"
                      name="address"
                      type="text"
                      autoComplete="address-line1"
                      onChange={() => {
                        selectedFullAddress.current = "";
                        setError(null);
                      }}
                      placeholder="123 Market St, San Francisco, CA 94103"
                      className="w-full bg-white border border-stone-300 rounded-lg px-4 py-3 text-[#111111] placeholder-stone-400 text-sm focus:outline-none focus:ring-2 focus:ring-[#C0392B] focus:border-transparent transition"
                    />
                  </AddressAutofill>
                  <p className="text-xs text-[#6B6B6B] mt-1.5">
                    Select an address from the dropdown for best results.
                  </p>
                </div>

                {/* Email */}
                <div>
                  <label
                    htmlFor="email"
                    className="block text-sm font-serif font-semibold text-[#111111] mb-1.5"
                  >
                    Your email
                  </label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    value={form.email}
                    onChange={handleEmailChange}
                    placeholder="you@example.com"
                    className="w-full bg-white border border-stone-300 rounded-lg px-4 py-3 text-[#111111] placeholder-stone-400 text-sm focus:outline-none focus:ring-2 focus:ring-[#C0392B] focus:border-transparent transition"
                  />
                </div>

                {/* Error */}
                {error && (
                  <p className="text-[#C0392B] text-sm" role="alert">
                    {error}
                  </p>
                )}

                {/* Submit */}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 bg-[#111111] text-white hover:bg-[#333333] disabled:opacity-60 disabled:cursor-not-allowed font-semibold rounded-lg px-6 py-3.5 text-sm transition-colors"
                >
                  {loading && <Spinner />}
                  {loading ? "Submitting…" : "Get Alerted"}
                </button>

                <p className="text-[#6B6B6B] text-xs text-center">
                  We&apos;ll send a verification email to confirm.
                </p>
              </form>
            )}
          </div>
        </section>
      </main>

      {/* ── Footer ──────────────────────────────────────────────────────────── */}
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
