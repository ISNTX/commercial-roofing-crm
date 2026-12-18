from datetime import UTC, date, datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from supabase import Client

from app.core.org import (
    OrgContext,
    crm_get,
    crm_query,
    log_activity,
    require_manager,
    require_org,
)
from app.core.supabase import get_supabase

router = APIRouter(prefix="/deals", tags=["deals"])

Stage = Literal["new", "contacted", "inspection", "estimate_sent", "negotiation", "won", "lost"]
STAGES: tuple[str, ...] = Stage.__args__
CLOSED = {"won", "lost"}


class DealIn(BaseModel):
    customer_id: str
    title: str = Field(min_length=1, max_length=200)
    stage: Stage = "new"
    value: float = Field(0, ge=0, le=100_000_000)
    expected_close: date | None = None


class DealPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    stage: Stage | None = None
    value: float | None = Field(None, ge=0, le=100_000_000)
    expected_close: date | None = None


def _serialize(row: dict) -> dict:
    return {k: (v.isoformat() if isinstance(v, date) else v) for k, v in row.items()}


@router.get("")
def list_deals(
    stage: Stage | None = None,
    customer_id: str | None = None,
    limit: int = Query(200, ge=1, le=500),
    ctx: OrgContext = Depends(require_org),
    supabase: Client = Depends(get_supabase),
):
    query = crm_query(supabase, "deals", ctx)
    if stage:
        query = query.eq("stage", stage)
    if customer_id:
        query = query.eq("customer_id", customer_id)
    deals = query.order("updated_at", desc=True).limit(limit).execute().data

    ids = sorted({d["customer_id"] for d in deals})
    names = {}
    if ids:
        rows = crm_query(supabase, "customers", ctx, "id, name").in_("id", ids).execute().data
        names = {r["id"]: r["name"] for r in rows}
    for d in deals:
        d["customer_name"] = names.get(d["customer_id"])
    return {"stages": list(STAGES), "items": deals}


@router.post("", status_code=201)
def create_deal(body: DealIn, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)):
    crm_get(supabase, "customers", body.customer_id, ctx, "Customer")
    row = {**_serialize(body.model_dump()), "org_id": ctx.org_id, "owner_id": ctx.user_id}
    if body.stage in CLOSED:
        row["closed_at"] = datetime.now(UTC).isoformat()
    deal = supabase.table("deals").insert(row).execute().data[0]
    log_activity(supabase, ctx, f"Deal opened: {deal['title']}", customer_id=deal["customer_id"], deal_id=deal["id"])
    return deal


def move_deal(supabase: Client, ctx: OrgContext, deal: dict, stage: str) -> dict:
    """Change a deal's stage and record it; used by estimates too."""
    if deal["stage"] == stage:
        return deal
    changes: dict = {"stage": stage, "closed_at": datetime.now(UTC).isoformat() if stage in CLOSED else None}
    updated = (
        supabase.table("deals").update(changes).eq("org_id", ctx.org_id).eq("id", deal["id"]).execute().data[0]
    )
    log_activity(
        supabase, ctx, f"Deal moved from {deal['stage']} to {stage}",
        customer_id=deal["customer_id"], deal_id=deal["id"],
    )
    return updated


@router.patch("/{deal_id}")
def update_deal(
    deal_id: str, body: DealPatch, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)
):
    deal = crm_get(supabase, "deals", deal_id, ctx, "Deal")
    changes = _serialize(body.model_dump(exclude_unset=True))
    stage = changes.pop("stage", None)
    if changes:
        deal = supabase.table("deals").update(changes).eq("org_id", ctx.org_id).eq("id", deal_id).execute().data[0]
    if stage:
        deal = move_deal(supabase, ctx, deal, stage)
    return deal


@router.delete("/{deal_id}", status_code=204)
def delete_deal(deal_id: str, ctx: OrgContext = Depends(require_manager), supabase: Client = Depends(get_supabase)):
    crm_get(supabase, "deals", deal_id, ctx, "Deal")
    supabase.table("deals").delete().eq("org_id", ctx.org_id).eq("id", deal_id).execute()
