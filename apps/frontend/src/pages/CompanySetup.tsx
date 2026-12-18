import { useState } from "react";
import { Button, ErrorNote, Field, Input } from "@/components/ui";
import { post, type Org } from "@/lib/crm";

export default function CompanySetup({ onCreated }: { onCreated: (org: Org) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="mx-auto mt-16 max-w-md rounded-lg border bg-white p-6">
      <h2 className="text-lg font-semibold">Set up your company</h2>
      <p className="mb-4 mt-1 text-sm text-slate-500">
        Your customers, deals, estimates and jobs are kept under your company, and only your team can see them.
      </p>
      <ErrorNote message={error} />
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            onCreated(await post<Org>("/orgs", { name }));
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Company name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Alamo City Roofing" required />
        </Field>
        <Button className="mt-4 w-full" disabled={busy || !name.trim()}>
          {busy ? "Creating…" : "Create company"}
        </Button>
      </form>
    </div>
  );
}
