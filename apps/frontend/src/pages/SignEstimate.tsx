import { useEffect, useState } from "react";
import { Button, ErrorNote, Field, Input } from "@/components/ui";
import { api, post, type PublicEstimate } from "@/lib/crm";
import { day, dayTime, money } from "@/lib/format";

// Public page: the customer opens it from the link, no sign-in.
export default function SignEstimate({ token }: { token: string }) {
  const [est, setEst] = useState<PublicEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = () => api<PublicEstimate>(`/public/estimates/${token}`, {}, false).then(setEst).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const respond = async (accept: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await post(`/public/estimates/${token}/respond`, { name, accept }, false);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!est) return <div className="mx-auto mt-16 max-w-2xl px-4"><ErrorNote message={error} />{!error && <p className="text-slate-400">Loading…</p>}</div>;

  return (
    <div className="mx-auto my-10 max-w-2xl px-4">
      <div className="rounded-lg border bg-white p-6">
        <div className="flex flex-wrap justify-between gap-2">
          <div>
            <div className="text-sm text-slate-500">{est.company}</div>
            <h1 className="text-xl font-semibold">Estimate #{est.number}: {est.title}</h1>
          </div>
          {est.valid_until && <div className="text-sm text-slate-500">Valid until {day(est.valid_until)}</div>}
        </div>
        {est.customer && (
          <p className="mt-3 text-sm">
            Prepared for {est.customer.name}
            {est.customer.address && <>, {[est.customer.address, est.customer.city, est.customer.state, est.customer.zip].filter(Boolean).join(", ")}</>}
          </p>
        )}

        <table className="mt-5 w-full text-sm">
          <thead className="border-b text-left text-slate-500">
            <tr><th className="py-2 font-medium">Item</th><th className="font-medium">Qty</th><th className="font-medium">Price</th><th className="text-right font-medium">Amount</th></tr>
          </thead>
          <tbody>
            {est.items.map((i, n) => (
              <tr key={n} className="border-b">
                <td className="py-2">{i.description}</td><td>{i.quantity}</td><td>{money(i.unit_price)}</td><td className="text-right">{money(i.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="ml-auto mt-4 w-56 space-y-1 text-sm">
          <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{money(est.subtotal)}</span></div>
          <div className="flex justify-between"><span className="text-slate-500">Tax ({(Number(est.tax_rate) * 100).toFixed(2)}%)</span><span>{money(est.tax)}</span></div>
          <div className="flex justify-between border-t pt-1 text-base font-semibold"><span>Total</span><span>{money(est.total)}</span></div>
        </div>
        {est.notes && <p className="mt-5 whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-sm">{est.notes}</p>}

        <div className="mt-6 border-t pt-5">
          <ErrorNote message={error} />
          {est.status === "sent" ? (
            <>
              <Field label="Type your full name to sign">
                <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </Field>
              <label className="mt-3 flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>I accept this estimate for {money(est.total)} and authorize {est.company || "the contractor"} to schedule the work.</span>
              </label>
              <div className="mt-4 flex gap-2">
                <Button disabled={busy || name.trim().length < 2 || !agree} onClick={() => respond(true)}>Accept and sign</Button>
                <Button variant="secondary" disabled={busy || name.trim().length < 2} onClick={() => respond(false)}>Decline</Button>
              </div>
            </>
          ) : (
            <p className="text-sm">
              This estimate was <strong>{est.status}</strong>
              {est.signed_name && <> by {est.signed_name}</>}
              {est.signed_at && <> on {dayTime(est.signed_at)}</>}. Thank you.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
