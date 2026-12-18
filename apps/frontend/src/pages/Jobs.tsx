import { useEffect, useState } from "react";
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, PageHeader, Select } from "@/components/ui";
import { api, patch, type Job, type JobStatus } from "@/lib/crm";
import { dayTime, label, money } from "@/lib/format";
import { go } from "@/lib/router";
import { cn } from "@/lib/utils";

const STATUSES: JobStatus[] = ["scheduled", "in_progress", "completed", "cancelled"];

// datetime-local wants "YYYY-MM-DDTHH:mm" in local time.
const toLocal = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export default function Jobs({ highlight }: { highlight?: string | null }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState<string | null>(highlight || null);
  const [draft, setDraft] = useState({ scheduled_start: "", scheduled_end: "", crew: "" });

  const load = () =>
    api<{ items: Job[] }>(`/jobs${status ? `?status=${status}` : ""}`)
      .then((r) => setJobs(r.items))
      .catch((e) => setError(e.message))
      .finally(() => setLoaded(true));
  useEffect(() => { load(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const j = jobs.find((x) => x.id === editing);
    if (j) setDraft({ scheduled_start: toLocal(j.scheduled_start), scheduled_end: toLocal(j.scheduled_end), crew: j.crew || "" });
  }, [editing, jobs]);

  const update = async (id: string, body: Record<string, unknown>) => {
    try {
      setError(null);
      await patch(`/jobs/${id}`, body);
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  return (
    <div>
      <PageHeader
        title="Jobs"
        subtitle="Scheduled work from accepted estimates, or added on a customer's page"
        actions={
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </Select>
        }
      />
      <ErrorNote message={error} />
      {loaded && jobs.length === 0 ? (
        <Empty>No jobs yet. When a customer accepts an estimate, schedule the job from the estimate.</Empty>
      ) : (
        <div className="space-y-3">
          {jobs.map((j) => (
            <Card key={j.id} className={cn(j.id === highlight && "ring-2 ring-slate-400")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-medium">{j.title}</div>
                  <button className="text-sm text-blue-700 hover:underline" onClick={() => go(`/customers/${j.customer_id}`)}>{j.customer_name}</button>
                  <div className="text-sm text-slate-500">{j.address || "No address"} · {money(j.contract_value)}</div>
                  <div className="text-sm text-slate-500">
                    {j.scheduled_start ? `Starts ${dayTime(j.scheduled_start)}` : "Not scheduled yet"}{j.crew && ` · Crew: ${j.crew}`}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge value={j.status} />
                  <Select className="w-36" value={j.status} onChange={(e) => update(j.id, { status: e.target.value })} aria-label="Job status">
                    {STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
                  </Select>
                  <Button variant="secondary" onClick={() => setEditing(editing === j.id ? null : j.id)}>{editing === j.id ? "Close" : "Schedule"}</Button>
                </div>
              </div>
              {editing === j.id && (
                <div className="mt-4 grid gap-3 border-t pt-4 md:grid-cols-4">
                  <Field label="Start"><Input type="datetime-local" value={draft.scheduled_start} onChange={(e) => setDraft({ ...draft, scheduled_start: e.target.value })} /></Field>
                  <Field label="End"><Input type="datetime-local" value={draft.scheduled_end} onChange={(e) => setDraft({ ...draft, scheduled_end: e.target.value })} /></Field>
                  <Field label="Crew"><Input value={draft.crew} onChange={(e) => setDraft({ ...draft, crew: e.target.value })} placeholder="Crew A" /></Field>
                  <div className="flex items-end">
                    <Button onClick={async () => {
                      const ok = await update(j.id, {
                        scheduled_start: draft.scheduled_start ? new Date(draft.scheduled_start).toISOString() : null,
                        scheduled_end: draft.scheduled_end ? new Date(draft.scheduled_end).toISOString() : null,
                        crew: draft.crew || null,
                      });
                      if (ok) setEditing(null);
                    }}>Save schedule</Button>
                  </div>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
