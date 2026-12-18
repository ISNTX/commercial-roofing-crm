-- RoofLeads Pro CRM core: organizations (one per contractor company),
-- customers, deals (sales pipeline), estimates with line items and e-sign,
-- jobs, and an activity timeline.
--
-- Tenant isolation: every CRM row carries org_id. The backend writes with
-- the service-role key (bypasses RLS) and scopes every query by the
-- caller's org itself; these RLS policies are the second line of defence
-- for any direct client access, limiting reads to members of the org.

create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists org_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  unique (org_id, user_id)
);
create index if not exists org_members_user_id_idx on org_members(user_id);

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  company text,
  email text,
  phone text,
  address text,
  city text,
  state text default 'TX',
  zip text,
  status text not null default 'lead' check (status in ('lead', 'prospect', 'customer', 'inactive')),
  source text,
  lead_id uuid references leads(id) on delete set null,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customers_org_id_idx on customers(org_id);
create unique index if not exists customers_org_lead_uidx on customers(org_id, lead_id) where lead_id is not null;

create table if not exists deals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  customer_id uuid not null references customers(id) on delete cascade,
  title text not null,
  stage text not null default 'new'
    check (stage in ('new', 'contacted', 'inspection', 'estimate_sent', 'negotiation', 'won', 'lost')),
  value numeric(12, 2) not null default 0,
  expected_close date,
  owner_id uuid references auth.users(id) on delete set null,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists deals_org_id_idx on deals(org_id);
create index if not exists deals_customer_id_idx on deals(customer_id);

create table if not exists estimates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  customer_id uuid not null references customers(id) on delete cascade,
  deal_id uuid references deals(id) on delete set null,
  number integer not null,
  title text not null,
  status text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'declined')),
  tax_rate numeric(6, 4) not null default 0,
  subtotal numeric(12, 2) not null default 0,
  tax numeric(12, 2) not null default 0,
  total numeric(12, 2) not null default 0,
  valid_until date,
  notes text,
  sign_token text unique,
  sent_at timestamptz,
  signed_name text,
  signed_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, number)
);
create index if not exists estimates_org_id_idx on estimates(org_id);

create table if not exists estimate_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  estimate_id uuid not null references estimates(id) on delete cascade,
  position integer not null default 0,
  description text not null,
  quantity numeric(12, 2) not null default 1,
  unit_price numeric(12, 2) not null default 0,
  amount numeric(12, 2) not null default 0
);
create index if not exists estimate_items_estimate_id_idx on estimate_items(estimate_id);

create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  customer_id uuid not null references customers(id) on delete cascade,
  estimate_id uuid references estimates(id) on delete set null,
  title text not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'in_progress', 'completed', 'cancelled')),
  address text,
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  crew text,
  contract_value numeric(12, 2) not null default 0,
  notes text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists jobs_org_id_idx on jobs(org_id);

create table if not exists activities (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  customer_id uuid references customers(id) on delete cascade,
  deal_id uuid references deals(id) on delete cascade,
  estimate_id uuid references estimates(id) on delete cascade,
  job_id uuid references jobs(id) on delete cascade,
  type text not null default 'note'
    check (type in ('note', 'call', 'email', 'meeting', 'system')),
  body text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists activities_customer_id_idx on activities(customer_id, created_at desc);

-- updated_at triggers (set_updated_at() comes from the init migration).
do $$
declare t text;
begin
  foreach t in array array['organizations', 'customers', 'deals', 'estimates', 'jobs'] loop
    execute format('drop trigger if exists %1$s_updated_at on %1$s', t);
    execute format(
      'create trigger %1$s_updated_at before update on %1$s for each row execute function set_updated_at()', t
    );
  end loop;
end $$;

-- RLS: members read their own org's rows; all writes go through the backend.
create or replace function is_org_member(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_members m where m.org_id = target and m.user_id = auth.uid());
$$;

alter table organizations enable row level security;
alter table org_members enable row level security;
create policy "orgs readable by members" on organizations
  for select to authenticated using (is_org_member(id));
create policy "memberships readable by the member" on org_members
  for select to authenticated using (user_id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['customers', 'deals', 'estimates', 'estimate_items', 'jobs', 'activities'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "%1$s readable by org members" on %1$s', t);
    execute format(
      'create policy "%1$s readable by org members" on %1$s for select to authenticated using (is_org_member(org_id))', t
    );
  end loop;
end $$;
