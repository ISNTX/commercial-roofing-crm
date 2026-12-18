import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, ErrorNote, Field, Input, PageHeader, Select, TextArea } from "@/components/ui";
import { api, patch, post, signLink, type Customer, type Deal, type Estimate, type EstimateItem, type Job } from "@/lib/crm";
import { day, dayTime, money } from "@/lib/format";
import { go } from "@/lib/router";

const emptyItem = (): EstimateItem => ({ description: "", quantity: 1, unit_price: 0 });

export default function EstimateEditor({ id, customerId }: { id?: string; customerId?: string }) {
  const [est, setEst] = useState<Estimate | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [title, setTitle] = useState("Roof replacement");
  const [dealId, setDealId] = useState("");
  const [taxPct, setTaxPct] = useState("8.25");
  const [validUntil, setValidUntil] = useState("");
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<EstimateItem[]>([emptyItem()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const custId = est?.customer_id || customerId;

  useEffect(() => {
    if (!id) return;
    api<Estimate>(`/estimates/${id}`).then((e) => {
      setEst(e);
      setTitle(e.title);
      setDealId(e.deal_id || "");
      setTaxPct(String(+(Number(e.tax_rate) * 100).toFixed(4)));
      setValidUntil(e.valid_until || "");
      setNotes(e.notes || "");
      setItems(e.items?.length ? e.items : [emptyItem()]);
    }).catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    if (!custId) return;
    api<Customer>(`/customers/${custId}`).then(setCustomer).catch((e) => setError(e.message));
    api<{ items: Deal[] }>(`/deals?customer_id=${custId}`).then((r) => setDeals(r.items)).catch(() => setDeals([]));
  }, [custId]);

  const editable = !est || est.status === "draft";
  const totals = useMemo(() => {
    const subtotal = items.reduce((a, i) => a + Math.round(Number(i.quantity) * Number(i.unit_price) * 100) / 100, 0);
    const tax = Math.round(subtotal * (Number(taxPct) / 100) * 100) / 100;
    return { subtotal, tax, total: subtotal + tax };
  }, [items, taxPct]);

  const payload = () => ({
    title,
    tax_rate: Number(taxPct || 0) / 100,
    valid_until: validUntil || null,
    notes: notes || null,
    items: items
      .filter((i) => i.description.trim())
      .map((i) => ({ description: i.description, quantity: Number(i.quantity), unit_price: Number(i.unit_price) })),
  });

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const save = () => act(async () => {
    if (est) {
      setEst(await patch<Estimate>(`/estimates/${est.id}`, payload()));
    } else {
      const created = await post<Estimate>("/estimates", { ...payload(), customer_id: custId, deal_id: dealId || null });
      go(`/estimates/${created.id}`);
    }
  });

  if (!custId) return <ErrorNote message={error || "Pick a customer first, from their page."} />;

  const setItem = (i: number, change: Partial<EstimateItem>) =>
    setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...change } : x)));

  return (
    <div>
      <PageHeader
        title={est ? `Estimate #${est.number}` : "New estimate"}
        subtitle={customer ? `For ${customer.name}` : undefined}
        actions={
          <>
            <Button variant="secondary" onClick={() => go(`/customers/${custId}`)}>Customer</Button>
            {editable && <Button disabled={busy || !title.trim()} onClick={save}>{est ? "Save draft" : "Create draft"}</Button>}
          </>
        }
      />
      <ErrorNote message={error} />

      {est && (
        <Card className="mb-4" title={<span className="flex items-center gap-2">Status <Badge value={est.status} /></span>}>
          {est.status === "draft" && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-slate-600">Sending locks the estimate and makes a link the customer can sign.</span>
              <Button disabled={busy} onClick={() => act(async () => {
                const { sign_token } = await post<{ sign_token: string }>(`/estimates/${est.id}/send`);
                setEst({ ...est, status: "sent", sign_token });
              })}>Lock and get signing link</Button>
            </div>
          )}
          {est.status !== "draft" && est.sign_token && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Input readOnly value={signLink(est.sign_token)} className="max-w-xl" onFocus={(e) => e.target.select()} />
              <Button variant="secondary" onClick={async () => {
                await navigator.clipboard.writeText(signLink(est.sign_token!));
                setCopied(true);
              }}>{copied ? "Copied" : "Copy link"}</Button>
              <span className="text-slate-500">Send this link to the customer by text or email.</span>
            </div>
          )}
          {est.signed_at && (
            <p className="mt-3 text-sm">
              {est.status === "accepted" ? "Accepted" : "Declined"} by <strong>{est.signed_name}</strong> on {dayTime(est.signed_at)}.
            </p>
          )}
          {est.status === "accepted" && (
            <Button className="mt-3" disabled={busy} onClick={() => act(async () => {
              const job = await post<Job>(`/estimates/${est.id}/job`);
              go(`/jobs?highlight=${job.id}`);
            })}>Schedule the job</Button>
          )}
        </Card>
      )}

      <Card title="Details">
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="Title" className="md:col-span-2"><Input value={title} disabled={!editable} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Sales tax %"><Input type="number" min="0" max="25" step="0.001" value={taxPct} disabled={!editable} onChange={(e) => setTaxPct(e.target.value)} /></Field>
          <Field label="Valid until"><Input type="date" value={validUntil} disabled={!editable} onChange={(e) => setValidUntil(e.target.value)} /></Field>
          {!est && deals.length > 0 && (
            <Field label="Deal" className="md:col-span-2">
              <Select value={dealId} onChange={(e) => setDealId(e.target.value)}>
                <option value="">No deal</option>
                {deals.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
              </Select>
            </Field>
          )}
        </div>

        <table className="mt-4 w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr><th className="py-2 font-medium">Description</th><th className="w-24 font-medium">Qty</th><th className="w-32 font-medium">Unit price</th><th className="w-28 text-right font-medium">Amount</th><th className="w-8" /></tr>
          </thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i} className="border-t">
                <td className="py-2 pr-2"><Input value={it.description} disabled={!editable} placeholder="e.g. Tear-off and re-roof, 30-year shingles" onChange={(e) => setItem(i, { description: e.target.value })} /></td>
                <td className="pr-2"><Input type="number" min="0" step="0.01" value={it.quantity} disabled={!editable} onChange={(e) => setItem(i, { quantity: Number(e.target.value) })} /></td>
                <td className="pr-2"><Input type="number" min="0" step="0.01" value={it.unit_price} disabled={!editable} onChange={(e) => setItem(i, { unit_price: Number(e.target.value) })} /></td>
                <td className="text-right">{money(Number(it.quantity) * Number(it.unit_price))}</td>
                <td className="text-right">{editable && items.length > 1 && <Button variant="ghost" aria-label="Remove line" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>×</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {editable && <Button variant="secondary" className="mt-2" onClick={() => setItems((xs) => [...xs, emptyItem()])}>Add line</Button>}

        <div className="ml-auto mt-4 w-64 space-y-1 text-sm">
          <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{money(totals.subtotal)}</span></div>
          <div className="flex justify-between"><span className="text-slate-500">Tax</span><span>{money(totals.tax)}</span></div>
          <div className="flex justify-between border-t pt-1 font-semibold"><span>Total</span><span>{money(totals.total)}</span></div>
          {est && <div className="text-xs text-slate-400">Saved total {money(est.total)}{est.valid_until && ` · valid until ${day(est.valid_until)}`}</div>}
        </div>

        <Field label="Notes and terms for the customer" className="mt-4">
          <TextArea value={notes} disabled={!editable} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </Card>
    </div>
  );
}
