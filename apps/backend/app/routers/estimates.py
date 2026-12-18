import secrets
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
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
from app.routers.deals import move_deal

router = APIRouter(prefix="/estimates", tags=["estimates"])
# No sign-in: the customer opens the estimate from a link with an unguessable token.
public_router = APIRouter(prefix="/public/estimates", tags=["public"])

CENT = Decimal("0.01")


class ItemIn(BaseModel):
    description: str = Field(min_length=1, max_length=500)
    quantity: Decimal = Field(Decimal(1), gt=0, le=1_000_000)
    unit_price: Decimal = Field(Decimal(0), ge=0, le=10_000_000)


class EstimateIn(BaseModel):
    customer_id: str
    deal_id: str | None = None
    title: str = Field(min_length=1, max_length=200)
    tax_rate: Decimal = Field(Decimal(0), ge=0, le=Decimal("0.25"), description="0.0825 for 8.25%")
    valid_until: date | None = None
    notes: str | None = Field(None, max_length=5000)
    items: list[ItemIn] = Field(default_factory=list, max_length=200)


class EstimatePatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    tax_rate: Decimal | None = Field(None, ge=0, le=Decimal("0.25"))
    valid_until: date | None = None
    notes: str | None = Field(None, max_length=5000)
    items: list[ItemIn] | None = Field(None, max_length=200)


class SignIn(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    accept: bool


def money(value) -> float:
    return float(Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP))


def compute_totals(items: list[ItemIn], tax_rate: Decimal) -> tuple[list[dict], dict]:
    rows, subtotal = [], Decimal(0)
    for pos, item in enumerate(items):
        amount = (item.quantity * item.unit_price).quantize(CENT, rounding=ROUND_HALF_UP)
        subtotal += amount
        rows.append(
            {
                "position": pos,
                "description": item.description.strip(),
                "quantity": float(item.quantity),
                "unit_price": money(item.unit_price),
                "amount": float(amount),
            }
        )
    tax = (subtotal * tax_rate).quantize(CENT, rounding=ROUND_HALF_UP)
    return rows, {
        "subtotal": float(subtotal),
        "tax_rate": float(tax_rate),
        "tax": float(tax),
        "total": float(subtotal + tax),
    }


def _items(supabase: Client, ctx_org_id: str, estimate_id: str) -> list[dict]:
    return (
        supabase.table("estimate_items")
        .select("*")
        .eq("org_id", ctx_org_id)
        .eq("estimate_id", estimate_id)
        .order("position")
        .execute()
        .data
    )


def _replace_items(supabase: Client, ctx: OrgContext, estimate_id: str, rows: list[dict]):
    supabase.table("estimate_items").delete().eq("org_id", ctx.org_id).eq("estimate_id", estimate_id).execute()
    if rows:
        supabase.table("estimate_items").insert(
            [{**r, "org_id": ctx.org_id, "estimate_id": estimate_id} for r in rows]
        ).execute()


def _next_number(supabase: Client, ctx: OrgContext) -> int:
    last = crm_query(supabase, "estimates", ctx, "number").order("number", desc=True).limit(1).execute().data
    return (last[0]["number"] + 1) if last else 1001


@router.get("")
def list_estimates(
    status: Literal["draft", "sent", "accepted", "declined"] | None = None,
    customer_id: str | None = None,
    limit: int = Query(100, ge=1, le=500),
    ctx: OrgContext = Depends(require_org),
    supabase: Client = Depends(get_supabase),
):
    query = crm_query(supabase, "estimates", ctx)
    if status:
        query = query.eq("status", status)
    if customer_id:
        query = query.eq("customer_id", customer_id)
    rows = query.order("number", desc=True).limit(limit).execute().data
    ids = sorted({r["customer_id"] for r in rows})
    names = {}
    if ids:
        names = {
            c["id"]: c["name"]
            for c in crm_query(supabase, "customers", ctx, "id, name").in_("id", ids).execute().data
        }
    for r in rows:
        r["customer_name"] = names.get(r["customer_id"])
        r.pop("sign_token", None)
    return {"items": rows}


@router.post("", status_code=201)
def create_estimate(
    body: EstimateIn, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)
):
    crm_get(supabase, "customers", body.customer_id, ctx, "Customer")
    if body.deal_id:
        deal = crm_get(supabase, "deals", body.deal_id, ctx, "Deal")
        if deal["customer_id"] != body.customer_id:
            raise HTTPException(status_code=422, detail="That deal belongs to another customer")
    rows, totals = compute_totals(body.items, body.tax_rate)
    estimate = (
        supabase.table("estimates")
        .insert(
            {
                "org_id": ctx.org_id,
                "customer_id": body.customer_id,
                "deal_id": body.deal_id,
                "number": _next_number(supabase, ctx),
                "title": body.title.strip(),
                "valid_until": body.valid_until.isoformat() if body.valid_until else None,
                "notes": body.notes,
                "created_by": ctx.user_id,
                **totals,
            }
        )
        .execute()
        .data[0]
    )
    _replace_items(supabase, ctx, estimate["id"], rows)
    log_activity(
        supabase, ctx, f"Estimate #{estimate['number']} drafted for ${totals['total']:,.2f}",
        customer_id=body.customer_id, estimate_id=estimate["id"],
    )
    return get_estimate(estimate["id"], ctx, supabase)


@router.get("/{estimate_id}")
def get_estimate(estimate_id: str, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)):
    estimate = crm_get(supabase, "estimates", estimate_id, ctx, "Estimate")
    return {**estimate, "items": _items(supabase, ctx.org_id, estimate_id)}


@router.patch("/{estimate_id}")
def update_estimate(
    estimate_id: str,
    body: EstimatePatch,
    ctx: OrgContext = Depends(require_org),
    supabase: Client = Depends(get_supabase),
):
    estimate = crm_get(supabase, "estimates", estimate_id, ctx, "Estimate")
    if estimate["status"] != "draft":
        raise HTTPException(status_code=409, detail="Only a draft estimate can be changed")
    changes = body.model_dump(exclude_unset=True, exclude={"items", "tax_rate"}, mode="json")
    if body.items is not None or body.tax_rate is not None:
        items = body.items
        if items is None:
            items = [ItemIn(**{k: i[k] for k in ("description", "quantity", "unit_price")})
                     for i in _items(supabase, ctx.org_id, estimate_id)]
        tax_rate = body.tax_rate if body.tax_rate is not None else Decimal(str(estimate["tax_rate"]))
        rows, totals = compute_totals(items, tax_rate)
        _replace_items(supabase, ctx, estimate_id, rows)
        changes.update(totals)
    if changes:
        supabase.table("estimates").update(changes).eq("org_id", ctx.org_id).eq("id", estimate_id).execute()
    return get_estimate(estimate_id, ctx, supabase)


@router.post("/{estimate_id}/send")
def send_estimate(estimate_id: str, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)):
    """Lock the estimate and create its signing link. Emailing it is left to the user for now."""
    estimate = crm_get(supabase, "estimates", estimate_id, ctx, "Estimate")
    if estimate["status"] not in ("draft", "sent"):
        raise HTTPException(status_code=409, detail="This estimate has already been answered")
    if not _items(supabase, ctx.org_id, estimate_id):
        raise HTTPException(status_code=422, detail="Add at least one line item first")
    token = estimate.get("sign_token") or secrets.token_urlsafe(32)
    supabase.table("estimates").update(
        {"status": "sent", "sign_token": token, "sent_at": datetime.now(UTC).isoformat()}
    ).eq("org_id", ctx.org_id).eq("id", estimate_id).execute()
    if estimate.get("deal_id"):
        deal = crm_get(supabase, "deals", estimate["deal_id"], ctx, "Deal")
        if deal["stage"] in ("new", "contacted", "inspection"):
            move_deal(supabase, ctx, deal, "estimate_sent")
    if estimate["status"] == "draft":
        log_activity(
            supabase, ctx, f"Estimate #{estimate['number']} sent",
            customer_id=estimate["customer_id"], estimate_id=estimate_id,
        )
    return {"sign_token": token}


@router.post("/{estimate_id}/job", status_code=201)
def job_from_estimate(
    estimate_id: str, ctx: OrgContext = Depends(require_org), supabase: Client = Depends(get_supabase)
):
    estimate = crm_get(supabase, "estimates", estimate_id, ctx, "Estimate")
    if estimate["status"] != "accepted":
        raise HTTPException(status_code=409, detail="Only an accepted estimate can become a job")
    existing = crm_query(supabase, "jobs", ctx).eq("estimate_id", estimate_id).limit(1).execute().data
    if existing:
        return existing[0]
    customer = crm_get(supabase, "customers", estimate["customer_id"], ctx, "Customer")
    job = (
        supabase.table("jobs")
        .insert(
            {
                "org_id": ctx.org_id,
                "customer_id": estimate["customer_id"],
                "estimate_id": estimate_id,
                "title": estimate["title"],
                "address": customer.get("address"),
                "contract_value": estimate["total"],
            }
        )
        .execute()
        .data[0]
    )
    log_activity(
        supabase, ctx, f"Job created from estimate #{estimate['number']}",
        customer_id=estimate["customer_id"], job_id=job["id"],
    )
    return job


@router.delete("/{estimate_id}", status_code=204)
def delete_estimate(
    estimate_id: str, ctx: OrgContext = Depends(require_manager), supabase: Client = Depends(get_supabase)
):
    crm_get(supabase, "estimates", estimate_id, ctx, "Estimate")
    supabase.table("estimates").delete().eq("org_id", ctx.org_id).eq("id", estimate_id).execute()


def _by_token(supabase: Client, token: str) -> dict:
    if len(token) < 20:
        raise HTTPException(status_code=404, detail="Estimate not found")
    rows = supabase.table("estimates").select("*").eq("sign_token", token).limit(1).execute().data
    if not rows or rows[0]["status"] == "draft":
        raise HTTPException(status_code=404, detail="Estimate not found")
    return rows[0]


@public_router.get("/{token}")
def public_estimate(token: str, supabase: Client = Depends(get_supabase)):
    est = _by_token(supabase, token)
    org = supabase.table("organizations").select("name").eq("id", est["org_id"]).limit(1).execute().data
    customer = (
        supabase.table("customers").select("name, address, city, state, zip")
        .eq("org_id", est["org_id"]).eq("id", est["customer_id"]).limit(1).execute().data
    )
    items = _items(supabase, est["org_id"], est["id"])
    return {
        "company": org[0]["name"] if org else None,
        "customer": customer[0] if customer else None,
        "number": est["number"],
        "title": est["title"],
        "status": est["status"],
        "subtotal": est["subtotal"],
        "tax_rate": est["tax_rate"],
        "tax": est["tax"],
        "total": est["total"],
        "valid_until": est["valid_until"],
        "notes": est["notes"],
        "signed_name": est["signed_name"],
        "signed_at": est["signed_at"],
        "items": [
            {k: i[k] for k in ("description", "quantity", "unit_price", "amount")} for i in items
        ],
    }


@public_router.post("/{token}/respond")
def respond_to_estimate(token: str, body: SignIn, supabase: Client = Depends(get_supabase)):
    est = _by_token(supabase, token)
    if est["status"] != "sent":
        raise HTTPException(status_code=409, detail="This estimate has already been answered")
    if est.get("valid_until") and date.fromisoformat(str(est["valid_until"])[:10]) < datetime.now(UTC).date():
        raise HTTPException(status_code=409, detail="This estimate has expired")
    status = "accepted" if body.accept else "declined"
    now = datetime.now(UTC).isoformat()
    supabase.table("estimates").update(
        {"status": status, "signed_name": body.name.strip(), "signed_at": now}
    ).eq("id", est["id"]).eq("org_id", est["org_id"]).execute()

    # Record it as the customer, inside the estimate's own organization.
    ctx = OrgContext(org_id=est["org_id"], user_id=None, role="member")
    log_activity(
        supabase, ctx, f"Estimate #{est['number']} {status} by {body.name.strip()}",
        customer_id=est["customer_id"], estimate_id=est["id"],
    )
    if est.get("deal_id"):
        deal = supabase.table("deals").select("*").eq("org_id", est["org_id"]).eq("id", est["deal_id"]).limit(1).execute().data
        if deal and deal[0]["stage"] not in ("won", "lost"):
            move_deal(supabase, ctx, deal[0], "won" if body.accept else "lost")
    if body.accept:
        supabase.table("customers").update({"status": "customer"}).eq("org_id", est["org_id"]).eq(
            "id", est["customer_id"]
        ).execute()
    return {"status": status}
