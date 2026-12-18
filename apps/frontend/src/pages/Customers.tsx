import { useEffect, useState } from "react";
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, PageHeader, Select, TextArea } from "@/components/ui";
import { api, post, CUSTOMER_STATUSES, type Customer } from "@/lib/crm";
import { day } from "@/lib/format";
import { go } from "@/lib/router";

const blank = { name: "", company: "", email: "", phone: "", address: "", city: "", zip: "", source: "", notes: "" };

export default function Customers() {
  const [items, setItems] = useState<Customer[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(blank);

  const load = () => {
    const params = new URLSearchParams({ limit: "100" });
    if (q.trim()) params.set("q", q.trim());
    if (status) params.set("status", status);
    setLoading(true);
    api<{ items: Customer[]; total: number }>(`/customers?${params}`)
      .then((r) => { setItems(r.items); setTotal(r.total); setError(null); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(load, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    try {
      const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim() !== ""));
      const created = await post<Customer>("/customers", body);
      go(`/customers/${created.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div>
      <PageHeader
        title="Customers"
        subtitle={`${total} total`}
        actions={<Button onClick={() => setAdding((v) => !v)}>{adding ? "Cancel" : "Add customer"}</Button>}
      />
      <ErrorNote message={error} />

      {adding && (
        <Card title="New customer" className="mb-4">
          <div className="grid gap-3 md:grid-cols-3">
            {(["name", "company", "email", "phone", "address", "city", "zip", "source"] as const).map((k) => (
              <Field key={k} label={k === "zip" ? "ZIP" : k[0].toUpperCase() + k.slice(1)}>
                <Input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} required={k === "name"} type={k === "email" ? "email" : "text"} />
              </Field>
            ))}
            <Field label="Notes" className="md:col-span-3">
              <TextArea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
          </div>
          <Button className="mt-3" disabled={!form.name.trim()} onClick={save}>Save customer</Button>
        </Card>
      )}

      <form className="mb-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); load(); }}>
        <Input className="max-w-xs" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="max-w-[10rem]" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {CUSTOMER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
        <Button variant="secondary">Search</Button>
      </form>

      {!loading && items.length === 0 ? (
        <Empty>No customers yet. Add one, or turn a permit lead into a customer from the Leads page.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-sm">
            <thead className="border-b bg-slate-50 text-left text-slate-500">
              <tr>{["Name", "Phone", "Address", "Status", "Source", "Added"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">Loading…</td></tr>
              ) : items.map((c) => (
                <tr key={c.id} className="cursor-pointer border-b last:border-0 hover:bg-slate-50" onClick={() => go(`/customers/${c.id}`)}>
                  <td className="px-4 py-3 font-medium">{c.name}{c.company && <div className="text-xs text-slate-500">{c.company}</div>}</td>
                  <td className="px-4 py-3">{c.phone || "—"}</td>
                  <td className="px-4 py-3">{[c.address, c.city].filter(Boolean).join(", ") || "—"}</td>
                  <td className="px-4 py-3"><Badge value={c.status} /></td>
                  <td className="px-4 py-3 text-slate-500">{c.source || "—"}</td>
                  <td className="px-4 py-3 text-slate-500">{day(c.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
