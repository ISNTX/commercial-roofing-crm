from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from supabase import Client

from app.core.org import OrgContext, crm_get, crm_query, require_org
from app.core.supabase import get_supabase

router = APIRouter(prefix="/activities", tags=["activities"])


class ActivityIn(BaseModel):
    customer_id: str
    type: Literal["note", "call", "email", "meeting"] = "note"
    body: str = Field(min_length=1, max_length=5000)
    deal_id: str | None = None
    job_id: str | None = None


@router.get("")
def list_activities(
    customer_id: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    ctx: OrgContext = Depends(require_org),
    supabase: Client = Depends(get_supabase),
):
    query = crm_query(supabase, "activities", ctx)
    if customer_id:
        query = query.eq("customer_id", customer_id)
    return {"items": query.order("created_at", desc=True).limit(limit).execute().data}


@router.post("", status_code=201)
def add_activity(body: ActivityIn, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)):
    crm_get(supabase, "customers", body.customer_id, ctx, "Customer")
    if body.deal_id:
        crm_get(supabase, "deals", body.deal_id, ctx, "Deal")
    if body.job_id:
        crm_get(supabase, "jobs", body.job_id, ctx, "Job")
    row = {
        **{k: v for k, v in body.model_dump().items() if v is not None},
        "org_id": ctx.org_id,
        "created_by": ctx.user_id,
    }
    return supabase.table("activities").insert(row).execute().data[0]
