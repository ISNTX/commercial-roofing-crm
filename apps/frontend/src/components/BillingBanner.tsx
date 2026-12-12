import { useEffect, useState } from "react";
import { fetchBillingStatus, startCheckout, type BillingStatus } from "@/lib/api";

// Shows nothing for subscribers. Everyone else sees what RoofLeads Pro is,
// what it costs, and one button to Stripe Checkout.
export default function BillingBanner() {
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const returned = new URLSearchParams(window.location.search).get("billing");

  useEffect(() => {
    fetchBillingStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  if (!status || status.active) {
    return returned === "success" ? (
      <div className="mb-4 rounded-md bg-green-50 px-4 py-2 text-sm text-green-800">
        Payment received. Your RoofLeads Pro subscription is active.
      </div>
    ) : null;
  }

  async function subscribe() {
    setBusy(true);
    setError(null);
    try {
      window.location.href = await startCheckout();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border bg-white px-4 py-3">
      <div className="text-sm">
        <p className="font-medium">
          {status.required ? "Subscribe to see your leads" : "RoofLeads Pro"}
        </p>
        <p className="text-slate-500">
          Daily roofing leads from official building permits, in your CRM. $1,500 setup, then $497 a month.
        </p>
        {error && <p className="mt-1 text-red-700">{error}</p>}
      </div>
      <button
        onClick={subscribe}
        disabled={busy}
        className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {busy ? "Opening checkout…" : "Subscribe"}
      </button>
    </div>
  );
}
