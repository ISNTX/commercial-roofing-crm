-- RoofLeads Pro billing: one row per Stripe subscription, written only by
-- the backend's Stripe webhook (service role). Users can read their own.

create table if not exists subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  stripe_customer_id text not null,
  stripe_subscription_id text not null unique,
  status text not null, -- Stripe status: active | trialing | past_due | canceled | ...
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists subscriptions_user_id_idx on subscriptions(user_id);

alter table subscriptions enable row level security;

create policy "subscriptions readable by owner" on subscriptions
  for select to authenticated using (user_id = auth.uid());
