import { useEffect, useState } from "react";
import { Card, ErrorNote, PageHeader } from "@/components/ui";
import { api, type Summary } from "@/lib/crm";
import { money } from "@/lib/format";

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border bg-white p-4">
      <div className="text-sm text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-400">{hint}</div>}
    </div>
  );
}

const sum = (r: Record<string, number> = {}) => Object.values(r).reduce((a, b) => a + b, 0);

export default function Overview() {
  const [s, setS] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Summary>("/orgs/summary").then(setS).catch((e) => setError(e.message));
  }, []);

  return (
    <div>
      <PageHeader title="Overview" subtitle="Where your sales and jobs stand today" />
      <ErrorNote message={error} />
      {s && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Open pipeline" value={money(s.pipeline_value)} hint={`${money(s.weighted_pipeline)} weighted by stage`} />
            <Tile label="Won deals" value={money(s.won_value)} />
            <Tile label="Accepted estimates" value={money(s.accepted_estimate_value)} hint={`${s.estimates.sent || 0} waiting on the customer`} />
            <Tile label="Booked jobs" value={money(s.booked_job_value)} hint={`${s.jobs.scheduled || 0} scheduled, ${s.jobs.in_progress || 0} in progress`} />
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <Card title={`Customers (${sum(s.customers)})`}>
              <ul className="space-y-1 text-sm">
                {["lead", "prospect", "customer", "inactive"].map((k) => (
                  <li key={k} className="flex justify-between"><span className="capitalize text-slate-600">{k}s</span><span>{s.customers[k] || 0}</span></li>
                ))}
              </ul>
            </Card>
            <Card title={`Deals (${sum(s.deals)})`}>
              <ul className="space-y-1 text-sm">
                {Object.entries(s.deals).map(([k, v]) => (
                  <li key={k} className="flex justify-between"><span className="text-slate-600">{k.replace(/_/g, " ")}</span><span>{v}</span></li>
                ))}
                {sum(s.deals) === 0 && <li className="text-slate-400">No deals yet. Open one from a customer.</li>}
              </ul>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
