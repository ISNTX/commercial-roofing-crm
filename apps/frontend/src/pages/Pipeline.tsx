import { useEffect, useState } from "react";
import { Empty, ErrorNote, PageHeader, Select } from "@/components/ui";
import { api, patch, type Deal, type Stage } from "@/lib/crm";
import { day, label, money } from "@/lib/format";
import { go } from "@/lib/router";

export default function Pipeline() {
  const [stages, setStages] = useState<Stage[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = () =>
    api<{ stages: Stage[]; items: Deal[] }>("/deals")
      .then((r) => { setStages(r.stages); setDeals(r.items); })
      .catch((e) => setError(e.message))
      .finally(() => setLoaded(true));
  useEffect(() => { load(); }, []);

  const move = async (deal: Deal, stage: Stage) => {
    setDeals((ds) => ds.map((d) => (d.id === deal.id ? { ...d, stage } : d)));
    try {
      await patch(`/deals/${deal.id}`, { stage });
    } catch (e) {
      setError((e as Error).message);
      load();
    }
  };

  const open = deals.filter((d) => d.stage !== "won" && d.stage !== "lost");
  return (
    <div>
      <PageHeader
        title="Pipeline"
        subtitle={`${open.length} open deals worth ${money(open.reduce((a, d) => a + Number(d.value), 0))}`}
      />
      <ErrorNote message={error} />
      {loaded && deals.length === 0 ? (
        <Empty>No deals yet. Open a customer and add a deal to start your pipeline.</Empty>
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {stages.map((stage) => {
            const col = deals.filter((d) => d.stage === stage);
            return (
              <div key={stage} className="w-64 shrink-0 rounded-lg bg-slate-100 p-2">
                <div className="mb-2 flex justify-between px-1 text-xs font-semibold uppercase text-slate-500">
                  <span>{label(stage)}</span>
                  <span>{money(col.reduce((a, d) => a + Number(d.value), 0))}</span>
                </div>
                <div className="space-y-2">
                  {col.map((d) => (
                    <div key={d.id} className="rounded-md border bg-white p-3 text-sm shadow-sm">
                      <button className="text-left font-medium hover:underline" onClick={() => go(`/customers/${d.customer_id}`)}>{d.title}</button>
                      <div className="text-slate-500">{d.customer_name}</div>
                      <div className="mt-1 flex justify-between text-xs text-slate-500">
                        <span>{money(d.value)}</span>
                        {d.expected_close && <span>Close {day(d.expected_close)}</span>}
                      </div>
                      <Select className="mt-2 py-1 text-xs" value={d.stage} onChange={(e) => move(d, e.target.value as Stage)} aria-label="Move to stage">
                        {stages.map((s) => <option key={s} value={s}>{label(s)}</option>)}
                      </Select>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
