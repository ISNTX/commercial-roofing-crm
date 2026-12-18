# RoofLeads Pro: one roofing system

ISNTX had three roofing codebases. They are being combined into this
repository, on the standard stack (GitHub + Supabase + Railway), as one
product: **RoofLeads Pro**, a roofing contractor CRM with a daily lead feed
from official building-permit data.

Stripe: product `isntx_roofleads_pro` in the **Isntx** Stripe account (listed
as "Crypto" in Stripe, `acct_1SyjteGc0ckSwVfk`), which already takes cards and
pays out. Prices by lookup key: `isntx_roofleads_pro_monthly` ($497/month) and
`isntx_roofleads_pro_setup` ($1,500 one-time). Ready-made purchase link for
both: https://buy.stripe.com/bJecN598s4Fk2ab3r487K0g. An earlier copy in the
"New Business" account is archived.

## The three sources

| Repository | What it holds | Decision |
|---|---|---|
| `ISNTX/commercial-roofing-crm` (this repo) | Permit scraper, FastAPI leads API, React dashboard, Supabase schema, self-healing run loop | **Home** of the unified system |
| `ISNTX/Txroofrepair` | Full contractor CRM built on Replit for J&K / TXRoofRepairs.com: customers, estimates and e-sign, jobs, crews, canvassing, pipeline, campaigns, contracts, customer portal, San Antonio permit + county deed scrapers, Stripe payment links | Port module by module (below); its data migrates |
| `Innovative-Solutions-Network/CRM-ROOFING-COMMERCIAL` | 99 lines: a weekly job that inserts `Sample Business N` rows with random scores at a demo address | Nothing to migrate; archive once this lands |

The Odessa/Midland scraper on `main` is not carried over: its storm and
"baseline" sources insert hardcoded addresses with random dollar values,
which breaks this repo's rule that scrapers never fabricate data. `main` should
be retired in favour of the deployed branch.

## Done

- **Real lead feed**: `apps/scraper/src/cities/sanAntonio.js`, ported from
  `Txroofrepair/server/scrapers/buildingPermitScraper.ts` and narrowed to roof
  work: re-roof, new residential and commercial buildings, commercial remodels,
  home additions and solar. Live check on 2026-12-12: 150 permits issued in the
  previous 14 days.
- **Billing**: `apps/backend/app/routers/billing.py`. Stripe Checkout
  (subscription plus setup fee), signed webhook, `/billing/status`, and a
  `BILLING_REQUIRED` switch that limits the leads API to subscribers.
  Dashboard shows a Subscribe banner to non-subscribers.

- **CRM core** (Dec 18, rebuilt on this repo's stack rather than copied from
  `Txroofrepair`, on Brandon's choice): companies with members and roles,
  customers (with "Add to CRM" from a permit lead), deals on a pipeline board,
  estimates with line items, sales tax and an online signing link, jobs with
  scheduling, and a timeline per customer. Migration
  `20261218000000_crm_core.sql`; routes in `apps/backend/app/routers/`
  (`orgs`, `customers`, `deals`, `estimates`, `jobs`, `activities`).

## Next, in order

1. **Data**: export J&K's Replit Postgres (`pg_dump` of the `Txroofrepair`
   database) and load the CRM tables into Supabase. Needs the Replit
   `DATABASE_URL`; the export contains customer personal data, so it moves
   straight from Replit into Supabase and is never committed.
2. **Accounts**: done for the CRM tables (see CRM core). Still to do: team
   invites, and billing per company instead of per user.
3. **More CRM modules**, rebuilt on this stack using `Txroofrepair` as the
   feature reference: estimate PDF and email delivery, invoices and payments,
   crews and calendar, canvassing, campaigns, contracts, customer portal.
4. **Learning**: feed lead outcomes (`status`: qualified / disqualified, won
   jobs) back into lead scoring (`Txroofrepair/server/services/leadScoringService.ts`).
5. **More cities**: one scraper per city open-data permit feed, verified
   against the live API before it is registered.

## Before selling

- This repository is public. Make it private before paid customers rely on it.
- Set `STRIPE_SECRET_KEY` on the backend Railway service to a secret (or
  restricted) key from the Isntx Stripe account, never from New Business.
- In the Isntx account, add a webhook endpoint at
  `https://<backend>/billing/webhook` for `checkout.session.completed` and
  `customer.subscription.created/updated/deleted`, and set its signing secret
  as `STRIPE_WEBHOOK_SECRET` on the backend.
- Set `APP_URL` on the backend to the dashboard URL so Checkout returns there.
- Apply `supabase/migrations/20261212000000_add_subscriptions.sql` once the
  Supabase project is restored.
- Turn off public sign-ups in Supabase Auth unless self-serve sign-up is wanted.
