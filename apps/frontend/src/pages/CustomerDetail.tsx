import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, ErrorNote, Field, Input, PageHeader, Select, TextArea } from "@/components/ui";
import { api, del, patch, post, CUSTOMER_STATUSES, type CustomerDetail as Detail, type Org } from "@/lib/crm";
import { day, dayTime, money } from "@/lib/format";
import { go } from "@/lib/router";

export default function CustomerDetail({ id, org }: { id: string; org: Org }) {
  const [c, setC] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteType, setNoteType] = useState("note");
  const [deal, setDeal] = useState({ title: "", value: "" });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    api<Detail>(`/customers/${id}`).then(setC).catch((e) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    try {
      setError(null);
      await fn();
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!c) return <div><ErrorNote message={error} />{!error && <p className="text-slate-400">Loading…</p>}</div>;

  const fields = ["name", "company", "email", "phone", "address", "city", "zip"] as const;

  return (
    <div>
      <PageHeader
        title={c.name}
        subtitle={[c.company, c.source && `Source: ${c.source}`].filter(Boolean).join(" · ")}
        actions={
          <>
            <Button variant="secondary" onClick={() => go("/customers")}>Back</Button>
            <Button onClick={() => go(`/estimates/new?customer=${c.id}`)}>New estimate</Button>
          </>
        }
      />
      <ErrorNote message={error} />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-1">
          <Card
            title="Contact"
            actions={
              editing ? (
                <>
                  <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
                  <Button onClick={() => run(async () => {
                    await patch(`/customers/${id}`, Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v.trim() || null])));
                    setEditing(false);
                  })}>Save</Button>
                </>
              ) : (
                <Button variant="secondary" onClick={() => { setDraft(Object.fromEntries(fields.map((f) => [f, c[f] || ""]))); setEditing(true); }}>Edit</Button>
              )
            }
          >
            {editing ? (
              <div className="space-y-2">
                {fields.map((f) => (
                  <Field key={f} label={f[0].toUpperCase() + f.slice(1)}>
                    <Input value={draft[f]} onChange={(e) => setDraft({ ...draft, [f]: e.target.value })} />
                  </Field>
                ))}
              </div>
            ) : (
              <dl className="space-y-2 text-sm">
                <div><dt className="text-slate-500">Phone</dt><dd>{c.phone ? <a className="text-blue-700" href={`tel:${c.phone}`}>{c.phone}</a> : "—"}</dd></div>
                <div><dt className="text-slate-500">Email</dt><dd>{c.email ? <a className="text-blue-700" href={`mailto:${c.email}`}>{c.email}</a> : "—"}</dd></div>
                <div><dt className="text-slate-500">Address</dt><dd>{[c.address, c.city, c.state, c.zip].filter(Boolean).join(", ") || "—"}</dd></div>
                <div>
                  <dt className="text-slate-500">Status</dt>
                  <dd>
                    <Select className="mt-1" value={c.status} onChange={(e) => run(() => patch(`/customers/${id}`, { status: e.target.value }))}>
                      {CUSTOMER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </Select>
                  </dd>
                </div>
                {c.notes && <div><dt className="text-slate-500">Notes</dt><dd className="whitespace-pre-wrap">{c.notes}</dd></div>}
              </dl>
            )}
            {org.role !== "member" && !editing && (
              <Button variant="danger" className="mt-4" onClick={() => {
                if (window.confirm(`Delete ${c.name} and all their deals, estimates and jobs?`)) {
                  run(async () => { await del(`/customers/${id}`); go("/customers"); });
                }
              }}>Delete customer</Button>
            )}
          </Card>

          <Card title="Deals">
            {c.deals.length === 0 && <p className="mb-3 text-sm text-slate-400">No deals yet.</p>}
            <ul className="mb-3 space-y-2 text-sm">
              {c.deals.map((d) => (
                <li key={d.id} className="flex items-center justify-between">
                  <span>{d.title} <span className="text-slate-500">{money(d.value)}</span></span>
                  <Badge value={d.stage} />
                </li>
              ))}
            </ul>
            <form className="flex gap-2" onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await post("/deals", { customer_id: id, title: deal.title, value: Number(deal.value || 0) });
                setDeal({ title: "", value: "" });
              });
            }}>
              <Input placeholder="Deal name" value={deal.title} onChange={(e) => setDeal({ ...deal, title: e.target.value })} required />
              <Input className="w-28" placeholder="Value" type="number" min="0" step="0.01" value={deal.value} onChange={(e) => setDeal({ ...deal, value: e.target.value })} />
              <Button variant="secondary">Add</Button>
            </form>
          </Card>
        </div>

        <div className="space-y-4 lg:col-span-2">
          <Card title="Estimates" actions={<Button variant="secondary" onClick={() => go(`/estimates/new?customer=${c.id}`)}>New</Button>}>
            {c.estimates.length === 0 ? <p className="text-sm text-slate-400">No estimates yet.</p> : (
              <table className="w-full text-sm">
                <tbody>
                  {c.estimates.map((e) => (
                    <tr key={e.id} className="cursor-pointer border-b last:border-0 hover:bg-slate-50" onClick={() => go(`/estimates/${e.id}`)}>
                      <td className="py-2">#{e.number} {e.title}</td>
                      <td className="py-2">{money(e.total)}</td>
                      <td className="py-2 text-right"><Badge value={e.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <Card title="Jobs">
            {c.jobs.length === 0 ? <p className="text-sm text-slate-400">No jobs yet. An accepted estimate can become a job.</p> : (
              <ul className="space-y-2 text-sm">
                {c.jobs.map((j) => (
                  <li key={j.id} className="flex items-center justify-between">
                    <span>{j.title} <span className="text-slate-500">· {dayTime(j.scheduled_start)}</span></span>
                    <Badge value={j.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Timeline">
            <form className="mb-4 flex flex-col gap-2 sm:flex-row" onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await post("/activities", { customer_id: id, type: noteType, body: note });
                setNote("");
              });
            }}>
              <Select className="sm:w-32" value={noteType} onChange={(e) => setNoteType(e.target.value)}>
                {["note", "call", "email", "meeting"].map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
              <TextArea rows={1} placeholder="Log a call, a visit or a note" value={note} onChange={(e) => setNote(e.target.value)} required />
              <Button variant="secondary">Log</Button>
            </form>
            <ol className="space-y-3 text-sm">
              {c.activities.map((a) => (
                <li key={a.id} className="border-l-2 border-slate-200 pl-3">
                  <div className="text-xs text-slate-400">{a.type === "system" ? "Update" : a.type} · {day(a.created_at)}</div>
                  <div className="whitespace-pre-wrap">{a.body}</div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}
