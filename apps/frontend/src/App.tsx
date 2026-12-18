import { useEffect, useState } from "react";
import { AuthProvider, useAuth } from "@/lib/AuthProvider";
import BillingBanner from "@/components/BillingBanner";
import { ErrorNote } from "@/components/ui";
import { api, type Org } from "@/lib/crm";
import { go, useRoute } from "@/lib/router";
import { cn } from "@/lib/utils";
import CompanySetup from "./pages/CompanySetup";
import CustomerDetail from "./pages/CustomerDetail";
import Customers from "./pages/Customers";
import EstimateEditor from "./pages/EstimateEditor";
import Estimates from "./pages/Estimates";
import Jobs from "./pages/Jobs";
import LeadsDashboard from "./pages/LeadsDashboard";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
import Pipeline from "./pages/Pipeline";
import SignEstimate from "./pages/SignEstimate";

const NAV = [
  ["overview", "Overview"],
  ["leads", "Permit leads"],
  ["customers", "Customers"],
  ["pipeline", "Pipeline"],
  ["estimates", "Estimates"],
  ["jobs", "Jobs"],
] as const;

function Page({ org }: { org: Org }) {
  const { parts, query } = useRoute();
  const [section, id] = parts;
  switch (section) {
    case undefined:
    case "overview":
      return <Overview />;
    case "leads":
      return <LeadsDashboard />;
    case "customers":
      return id ? <CustomerDetail key={id} id={id} org={org} /> : <Customers />;
    case "pipeline":
      return <Pipeline />;
    case "estimates":
      if (id === "new") return <EstimateEditor key={`new-${query.get("customer")}`} customerId={query.get("customer") || undefined} />;
      return id ? <EstimateEditor key={id} id={id} /> : <Estimates />;
    case "jobs":
      return <Jobs highlight={query.get("highlight")} />;
    default:
      return <Overview />;
  }
}

function AppShell() {
  const { session, loading, signOut } = useAuth();
  const { parts } = useRoute();
  const [org, setOrg] = useState<Org | null>(null);
  const [orgState, setOrgState] = useState<"loading" | "none" | "ready" | "error">("loading");
  const [orgError, setOrgError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    setOrgState("loading");
    api<{ orgs: Org[] }>("/orgs/me")
      .then((r) => {
        setOrg(r.orgs[0] || null);
        setOrgState(r.orgs.length ? "ready" : "none");
      })
      .catch((e) => {
        setOrgError(e.message);
        setOrgState("error");
      });
  }, [session]);

  // The customer's signing page needs no account.
  if (parts[0] === "sign" && parts[1]) return <SignEstimate token={parts[1]} />;

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center text-slate-400">Loading…</div>;
  }
  if (!session) return <Login />;

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="border-b bg-white md:w-56 md:border-b-0 md:border-r">
        <div className="px-5 py-4">
          <div className="text-lg font-semibold">RoofLeads Pro</div>
          <div className="text-xs text-slate-500">{org?.name || "Roofing CRM"}</div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:overflow-visible">
          {NAV.map(([key, text]) => {
            const active = (parts[0] || "overview") === key;
            return (
              <button
                key={key}
                onClick={() => go(`/${key}`)}
                className={cn(
                  "whitespace-nowrap rounded-md px-3 py-2 text-left text-sm",
                  active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                )}
              >
                {text}
              </button>
            );
          })}
        </nav>
        <div className="hidden px-3 pb-4 md:block">
          <button onClick={signOut} className="w-full rounded-md border px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50">
            Sign out
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-6">
        <BillingBanner />
        {orgState === "loading" && <p className="text-slate-400">Loading…</p>}
        {orgState === "error" && <ErrorNote message={orgError} />}
        {orgState === "none" && (
          <CompanySetup onCreated={(o) => { setOrg(o); setOrgState("ready"); go("/overview"); }} />
        )}
        {orgState === "ready" && org && <Page org={org} />}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
