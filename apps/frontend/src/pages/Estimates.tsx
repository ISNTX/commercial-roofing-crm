import { useEffect, useState } from "react";
import { Badge, Empty, ErrorNote, PageHeader, Select } from "@/components/ui";
import { api, type Estimate } from "@/lib/crm";
import { day, money } from "@/lib/format";
import { go } from "@/lib/router";

export default function Estimates() {
  const [items, setItems] = useState<Estimate[]>([]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api<{ items: Estimate[] }>(`/estimates${status ? `?status=${status}` : ""}`)
      .then((r) => setItems(r.items))
      .catch((e) => setError(e.message))
      .finally(() => setLoaded(true));
  }, [status]);

  return (
    <div>
      <PageHeader
        title="Estimates"
        subtitle="Start a new estimate from the customer's page"
        actions={
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {["draft", "sent", "accepted", "declined"].map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        }
      />
      <ErrorNote message={error} />
      {loaded && items.length === 0 ? (
        <Empty>No estimates here yet.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-sm">
            <thead className="border-b bg-slate-50 text-left text-slate-500">
              <tr>{["#", "Title", "Customer", "Total", "Status", "Created"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <tr key={e.id} className="cursor-pointer border-b last:border-0 hover:bg-slate-50" onClick={() => go(`/estimates/${e.id}`)}>
                  <td className="px-4 py-3">{e.number}</td>
                  <td className="px-4 py-3 font-medium">{e.title}</td>
                  <td className="px-4 py-3">{e.customer_name || "—"}</td>
                  <td className="px-4 py-3">{money(e.total)}</td>
                  <td className="px-4 py-3"><Badge value={e.status} /></td>
                  <td className="px-4 py-3 text-slate-500">{day(e.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
