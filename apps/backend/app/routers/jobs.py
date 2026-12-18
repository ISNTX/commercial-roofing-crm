from datetime import UTC, datetime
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

router = APIRouter(prefix="/jobs", tags=["jobs"])

JobStatus = Literal["scheduled", "in_progress", "completed", "cancelled"]


class JobIn(BaseModel):
    customer_id: str
    title: str = Field(min_length=1, max_length=200)
    status: JobStatus = "scheduled"
    address: str | None = Field(None, max_length=300)
    scheduled_start: datetime | None = None
    scheduled_end: datetime | None = None
    crew: str | None = Field(None, max_length=200)
    contract_value: float = Field(0, ge=0, le=100_000_000)
    notes: str | None = Field(None, max_length=5000)


class JobPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    status: JobStatus | None = None
    address: str | None = Field(None, max_length=300)
    scheduled_start: datetime | None = None
    scheduled_end: datetime | None = None
    crew: str | None = Field(None, max_length=200)
    contract_value: float | None = Field(None, ge=0, le=100_000_000)
    notes: str | None = Field(None, max_length=5000)


def _dump(model: BaseModel, **kw) -> dict:
    return model.model_dump(mode="json", **kw)


@router.get("")
def list_jobs(
    status: JobStatus | None = None,
    customer_id: str | None = None,
    limit: int = Query(100, ge=1, le=500),
    ctx: OrgContext = Depends(require_org),
    supabase: Client = Depends(get_supabase),
):
    query = crm_query(supabase, "jobs", ctx)
    if status:
        query = query.eq("status", status)
    if customer_id:
        query = query.eq("customer_id", customer_id)
    jobs = query.order("scheduled_start").limit(limit).execute().data
    ids = sorted({j["customer_id"] for j in jobs})
    names = {}
    if ids:
        rows = crm_query(supabase, "customers", ctx, "id, name").in_("id", ids).execute().data
        names = {r["id"]: r["name"] for r in rows}
    for j in jobs:
        j["customer_name"] = names.get(j["customer_id"])
    return {"items": jobs}


def _check_window(start, end):
    if start and end and end < start:
        raise HTTPException(status_code=422, detail="The job can't end before it starts")


@router.post("", status_code=201)
def create_job(body: JobIn, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)):
    customer = crm_get(supabase, "customers", body.customer_id, ctx, "Customer")
    _check_window(body.scheduled_start, body.scheduled_end)
    row = {**_dump(body), "org_id": ctx.org_id}
    row["address"] = row.get("address") or customer.get("address")
    job = supabase.table("jobs").insert(row).execute().data[0]
    log_activity(supabase, ctx, f"Job created: {job['title']}", customer_id=job["customer_id"], job_id=job["id"])
    return job


@router.patch("/{job_id}")
def update_job(
    job_id: str, body: JobPatch, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)
):
    job = crm_get(supabase, "jobs", job_id, ctx, "Job")
    changes = _dump(body, exclude_unset=True)
    if not changes:
        return job
    _check_window(
        body.scheduled_start or (job.get("scheduled_start") and datetime.fromisoformat(job["scheduled_start"])),
        body.scheduled_end or (job.get("scheduled_end") and datetime.fromisoformat(job["scheduled_end"])),
    )
    if changes.get("status") == "completed" and job["status"] != "completed":
        changes["completed_at"] = datetime.now(UTC).isoformat()
    updated = supabase.table("jobs").update(changes).eq("org_id", ctx.org_id).eq("id", job_id).execute().data[0]
    if "status" in changes and changes["status"] != job["status"]:
        log_activity(
            supabase, ctx, f"Job {job['title']} is now {changes['status'].replace('_', ' ')}",
            customer_id=job["customer_id"], job_id=job_id,
        )
        if changes["status"] == "completed":
            supabase.table("customers").update({"status": "customer"}).eq("org_id", ctx.org_id).eq(
                "id", job["customer_id"]
            ).execute()
    return updated


@router.delete("/{job_id}", status_code=204)
def delete_job(job_id: str, ctx: OrgContext = Depends(require_manager), supabase: Client = Depends(get_supabase)):
    crm_get(supabase, "jobs", job_id, ctx, "Job")
    supabase.table("jobs").delete().eq("org_id", ctx.org_id).eq("id", job_id).execute()
