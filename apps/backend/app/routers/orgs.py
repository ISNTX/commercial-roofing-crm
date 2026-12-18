from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from supabase import Client

from app.core.org import OrgContext, crm_query, memberships, require_org
from app.core.supabase import get_supabase
from app.routers.billing import require_active_subscription

router = APIRouter(prefix="/orgs", tags=["orgs"])

# Rough win likelihood per stage, used for the weighted pipeline figure.
STAGE_WEIGHTS = {
    "new": 0.1,
    "contacted": 0.2,
    "inspection": 0.4,
    "estimate_sent": 0.6,
    "negotiation": 0.8,
    "won": 1.0,
    "lost": 0.0,
}


class OrgCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)


@router.get("/me")
def my_orgs(user=Depends(require_active_subscription), supabase: Client = Depends(get_supabase)):
    rows = memberships(supabase, user.id)
    if not rows:
        return {"orgs": []}
    ids = [r["org_id"] for r in rows]
    orgs = {o["id"]: o for o in supabase.table("organizations").select("id, name").in_("id", ids).execute().data}
    return {
        "orgs": [
            {"id": r["org_id"], "name": orgs.get(r["org_id"], {}).get("name"), "role": r["role"]}
            for r in rows
        ]
    }


@router.post("", status_code=201)
def create_org(
    body: OrgCreate,
    user=Depends(require_active_subscription),
    supabase: Client = Depends(get_supabase),
):
    # One company per person for now; invites come with team management.
    if memberships(supabase, user.id):
        raise HTTPException(status_code=409, detail="You already belong to a company")
    org = supabase.table("organizations").insert({"name": body.name.strip()}).execute().data[0]
    supabase.table("org_members").insert(
        {"org_id": org["id"], "user_id": user.id, "role": "owner"}
    ).execute()
    return {"id": org["id"], "name": org["name"], "role": "owner"}


@router.get("/summary")
def summary(ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)):
    customers = crm_query(supabase, "customers", ctx, "status").execute().data
    deals = crm_query(supabase, "deals", ctx, "stage, value").execute().data
    estimates = crm_query(supabase, "estimates", ctx, "status, total").execute().data
    jobs = crm_query(supabase, "jobs", ctx, "status, contract_value").execute().data

    def count(rows, key):
        out: dict[str, int] = {}
        for r in rows:
            out[r[key]] = out.get(r[key], 0) + 1
        return out

    open_deals = [d for d in deals if d["stage"] not in ("won", "lost")]
    return {
        "customers": count(customers, "status"),
        "deals": count(deals, "stage"),
        "pipeline_value": round(sum(float(d["value"] or 0) for d in open_deals), 2),
        "weighted_pipeline": round(
            sum(float(d["value"] or 0) * STAGE_WEIGHTS[d["stage"]] for d in open_deals), 2
        ),
        "won_value": round(sum(float(d["value"] or 0) for d in deals if d["stage"] == "won"), 2),
        "estimates": count(estimates, "status"),
        "accepted_estimate_value": round(
            sum(float(e["total"] or 0) for e in estimates if e["status"] == "accepted"), 2
        ),
        "jobs": count(jobs, "status"),
        "booked_job_value": round(
            sum(float(j["contract_value"] or 0) for j in jobs if j["status"] != "cancelled"), 2
        ),
    }
