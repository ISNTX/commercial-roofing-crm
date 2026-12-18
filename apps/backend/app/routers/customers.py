from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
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

router = APIRouter(prefix="/customers", tags=["customers"])

Status = Literal["lead", "prospect", "customer", "inactive"]
# Light check only; delivery is what proves an address.
EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"


class CustomerIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    company: str | None = Field(None, max_length=200)
    email: str | None = Field(None, max_length=254, pattern=EMAIL_PATTERN)
    phone: str | None = Field(None, max_length=40)
    address: str | None = Field(None, max_length=300)
    city: str | None = Field(None, max_length=100)
    state: str | None = Field("TX", max_length=2)
    zip: str | None = Field(None, max_length=10)
    status: Status = "lead"
    source: str | None = Field(None, max_length=100)
    notes: str | None = Field(None, max_length=5000)


class CustomerPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=200)
    company: str | None = Field(None, max_length=200)
    email: str | None = Field(None, max_length=254, pattern=EMAIL_PATTERN)
    phone: str | None = Field(None, max_length=40)
    address: str | None = Field(None, max_length=300)
    city: str | None = Field(None, max_length=100)
    state: str | None = Field(None, max_length=2)
    zip: str | None = Field(None, max_length=10)
    status: Status | None = None
    source: str | None = Field(None, max_length=100)
    notes: str | None = Field(None, max_length=5000)


@router.get("")
def list_customers(
    q: str | None = Query(None, max_length=100, description="Search by name"),
    status: Status | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    ctx: OrgContext = Depends(require_org),
    supabase: Client = Depends(get_supabase),
):
    query = crm_query(supabase, "customers", ctx, count="exact")
    if status:
        query = query.eq("status", status)
    if q:
        # Strip PostgREST pattern characters so a search can't widen itself.
        term = "".join(ch for ch in q if ch not in "%_*,()").strip()
        if term:
            query = query.ilike("name", f"%{term}%")
    result = query.order("created_at", desc=True).range(offset, offset + limit - 1).execute()
    return {"items": result.data, "total": result.count, "limit": limit, "offset": offset}


@router.post("", status_code=201)
def create_customer(
    body: CustomerIn, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)
):
    row = {**body.model_dump(), "org_id": ctx.org_id, "created_by": ctx.user_id}
    customer = supabase.table("customers").insert(row).execute().data[0]
    log_activity(supabase, ctx, f"Customer {customer['name']} added", customer_id=customer["id"])
    return customer


@router.post("/from-lead/{lead_id}", status_code=201)
def customer_from_lead(
    lead_id: str, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)
):
    existing = crm_query(supabase, "customers", ctx).eq("lead_id", lead_id).limit(1).execute().data
    if existing:
        return existing[0]
    lead_rows = supabase.table("leads").select("*").eq("id", lead_id).limit(1).execute().data
    if not lead_rows:
        raise HTTPException(status_code=404, detail="Lead not found")
    lead = lead_rows[0]
    name = lead.get("contact_name") or lead.get("address") or "Permit lead"
    customer = (
        supabase.table("customers")
        .insert(
            {
                "org_id": ctx.org_id,
                "name": name,
                "phone": lead.get("contact_phone"),
                "email": lead.get("contact_email"),
                "address": lead.get("address"),
                "city": lead.get("city"),
                "state": lead.get("state") or "TX",
                "zip": lead.get("zip"),
                "status": "lead",
                "source": f"permit:{lead.get('source') or 'unknown'}",
                "lead_id": lead_id,
                "created_by": ctx.user_id,
            }
        )
        .execute()
        .data[0]
    )
    log_activity(supabase, ctx, "Added from a permit lead", customer_id=customer["id"])
    return customer


@router.get("/{customer_id}")
def get_customer(
    customer_id: str, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)
):
    customer = crm_get(supabase, "customers", customer_id, ctx, "Customer")

    def related(table, order="created_at"):
        return (
            crm_query(supabase, table, ctx)
            .eq("customer_id", customer_id)
            .order(order, desc=True)
            .execute()
            .data
        )

    return {
        **customer,
        "deals": related("deals"),
        "estimates": related("estimates"),
        "jobs": related("jobs"),
        "activities": related("activities"),
    }


@router.patch("/{customer_id}")
def update_customer(
    customer_id: str,
    body: CustomerPatch,
    ctx: OrgContext = Depends(require_org),
    supabase: Client = Depends(get_supabase),
):
    before = crm_get(supabase, "customers", customer_id, ctx, "Customer")
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        return before
    updated = (
        supabase.table("customers")
        .update(changes)
        .eq("org_id", ctx.org_id)
        .eq("id", customer_id)
        .execute()
        .data[0]
    )
    if "status" in changes and changes["status"] != before["status"]:
        log_activity(
            supabase, ctx, f"Status changed from {before['status']} to {changes['status']}",
            customer_id=customer_id,
        )
    return updated


@router.delete("/{customer_id}", status_code=204)
def delete_customer(
    customer_id: str, ctx: OrgContext = Depends(require_manager), supabase: Client = Depends(get_supabase)
):
    crm_get(supabase, "customers", customer_id, ctx, "Customer")
    supabase.table("customers").delete().eq("org_id", ctx.org_id).eq("id", customer_id).execute()
