import { supabase } from "./supabaseClient";

const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth) {
    const { data } = await supabase.auth.getSession();
    if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  }
  const res = await fetch(`${API_URL}${path}`, { ...init, headers: { ...headers, ...init.headers } });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = Array.isArray(body.detail)
      ? body.detail.map((d: { msg: string }) => d.msg).join("; ")
      : body.detail;
    throw new ApiError(res.status, detail || `Request failed (${res.status})`);
  }
  return body as T;
}

export const post = <T>(path: string, body?: unknown, auth = true) =>
  api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }, auth);
export const patch = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
export const del = (path: string) => api<void>(path, { method: "DELETE" });

export type CustomerStatus = "lead" | "prospect" | "customer" | "inactive";
export const CUSTOMER_STATUSES: CustomerStatus[] = ["lead", "prospect", "customer", "inactive"];

export interface Org {
  id: string;
  name: string;
  role: "owner" | "admin" | "member";
}

export interface Customer {
  id: string;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  status: CustomerStatus;
  source: string | null;
  notes: string | null;
  created_at: string;
}

export type Stage = "new" | "contacted" | "inspection" | "estimate_sent" | "negotiation" | "won" | "lost";

export interface Deal {
  id: string;
  customer_id: string;
  customer_name?: string | null;
  title: string;
  stage: Stage;
  value: number;
  expected_close: string | null;
  closed_at: string | null;
  updated_at: string;
}

export interface EstimateItem {
  description: string;
  quantity: number;
  unit_price: number;
  amount?: number;
}

export type EstimateStatus = "draft" | "sent" | "accepted" | "declined";

export interface Estimate {
  id: string;
  customer_id: string;
  customer_name?: string | null;
  deal_id: string | null;
  number: number;
  title: string;
  status: EstimateStatus;
  tax_rate: number;
  subtotal: number;
  tax: number;
  total: number;
  valid_until: string | null;
  notes: string | null;
  sign_token?: string | null;
  signed_name: string | null;
  signed_at: string | null;
  sent_at: string | null;
  items?: EstimateItem[];
  created_at: string;
}

export type JobStatus = "scheduled" | "in_progress" | "completed" | "cancelled";

export interface Job {
  id: string;
  customer_id: string;
  customer_name?: string | null;
  estimate_id: string | null;
  title: string;
  status: JobStatus;
  address: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  crew: string | null;
  contract_value: number;
  notes: string | null;
}

export interface Activity {
  id: string;
  type: string;
  body: string;
  created_at: string;
}

export interface CustomerDetail extends Customer {
  deals: Deal[];
  estimates: Estimate[];
  jobs: Job[];
  activities: Activity[];
}

export interface Summary {
  customers: Record<string, number>;
  deals: Record<string, number>;
  pipeline_value: number;
  weighted_pipeline: number;
  won_value: number;
  estimates: Record<string, number>;
  accepted_estimate_value: number;
  jobs: Record<string, number>;
  booked_job_value: number;
}

export interface PublicEstimate {
  company: string | null;
  customer: { name: string; address: string | null; city: string | null; state: string | null; zip: string | null } | null;
  number: number;
  title: string;
  status: EstimateStatus;
  subtotal: number;
  tax_rate: number;
  tax: number;
  total: number;
  valid_until: string | null;
  notes: string | null;
  signed_name: string | null;
  signed_at: string | null;
  items: EstimateItem[];
}

export const signLink = (token: string) => `${window.location.origin}/#/sign/${token}`;
