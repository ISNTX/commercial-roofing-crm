from datetime import UTC, datetime

import stripe
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from supabase import Client

from app.core.auth import require_user
from app.core.config import settings
from app.core.supabase import get_supabase

router = APIRouter(prefix="/billing", tags=["billing"])

ACTIVE_STATUSES = {"active", "trialing"}


def _stripe():
    if not settings.stripe_secret_key:
        raise HTTPException(status_code=503, detail="Billing is not configured on the server")
    stripe.api_key = settings.stripe_secret_key
    return stripe


def get_subscription(supabase: Client, user_id: str) -> dict | None:
    result = (
        supabase.table("subscriptions")
        .select("status, current_period_end, stripe_customer_id")
        .eq("user_id", user_id)
        .order("updated_at", desc=True)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


def require_active_subscription(
    user=Depends(require_user), supabase: Client = Depends(get_supabase)
):
    """Gate for paid routes; a no-op unless BILLING_REQUIRED is on."""
    if not settings.billing_required:
        return user
    sub = get_subscription(supabase, user.id)
    if not sub or sub["status"] not in ACTIVE_STATUSES:
        raise HTTPException(status_code=402, detail="An active RoofLeads Pro subscription is required")
    return user


@router.get("/status")
def billing_status(user=Depends(require_user), supabase: Client = Depends(get_supabase)):
    sub = get_subscription(supabase, user.id)
    return {
        "active": bool(sub and sub["status"] in ACTIVE_STATUSES),
        "status": sub["status"] if sub else None,
        "current_period_end": sub["current_period_end"] if sub else None,
        "required": settings.billing_required,
    }


@router.post("/checkout")
def create_checkout(user=Depends(require_user), supabase: Client = Depends(get_supabase)):
    s = _stripe()
    keys = [settings.stripe_monthly_lookup_key, settings.stripe_setup_lookup_key]
    prices = {p.lookup_key: p.id for p in s.Price.list(lookup_keys=keys, active=True).data}
    if settings.stripe_monthly_lookup_key not in prices:
        raise HTTPException(status_code=503, detail="The RoofLeads Pro price was not found in Stripe")

    line_items = [{"price": prices[k], "quantity": 1} for k in keys if k in prices]
    existing = get_subscription(supabase, user.id)
    base = settings.app_url.rstrip("/")
    params = {
        "mode": "subscription",
        "line_items": line_items,
        "client_reference_id": user.id,
        "subscription_data": {"metadata": {"user_id": user.id, "product": "isntx_roofleads_pro"}},
        "success_url": f"{base}/?billing=success",
        "cancel_url": f"{base}/?billing=cancelled",
    }
    if existing and existing.get("stripe_customer_id"):
        params["customer"] = existing["stripe_customer_id"]
    else:
        params["customer_email"] = user.email
    session = s.checkout.Session.create(**params)
    return {"url": session.url}


def _period_end(subscription) -> str | None:
    # Newer API versions keep the period on the subscription item.
    end = subscription.get("current_period_end")
    if end is None:
        items = (subscription.get("items") or {}).get("data") or []
        end = items[0].get("current_period_end") if items else None
    return datetime.fromtimestamp(end, UTC).isoformat() if end else None


def _save_subscription(supabase: Client, subscription, user_id: str | None):
    user_id = user_id or (subscription.get("metadata") or {}).get("user_id")
    if not user_id:
        return
    supabase.table("subscriptions").upsert(
        {
            "user_id": user_id,
            "stripe_customer_id": subscription["customer"],
            "stripe_subscription_id": subscription["id"],
            "status": subscription["status"],
            "current_period_end": _period_end(subscription),
            "updated_at": datetime.now(UTC).isoformat(),
        },
        on_conflict="stripe_subscription_id",
    ).execute()


@router.post("/webhook")
async def stripe_webhook(
    request: Request,
    stripe_signature: str | None = Header(None),
    supabase: Client = Depends(get_supabase),
):
    if not settings.stripe_webhook_secret:
        raise HTTPException(status_code=503, detail="Billing webhook is not configured")
    payload = await request.body()
    try:
        event = stripe.Webhook.construct_event(payload, stripe_signature, settings.stripe_webhook_secret)
    except (ValueError, stripe.error.SignatureVerificationError) as exc:
        raise HTTPException(status_code=400, detail="Invalid webhook signature") from exc

    obj = event["data"]["object"]
    if event["type"] == "checkout.session.completed" and obj.get("subscription"):
        s = _stripe()
        subscription = s.Subscription.retrieve(obj["subscription"])
        _save_subscription(supabase, subscription, obj.get("client_reference_id"))
    elif event["type"] in (
        "customer.subscription.created",
        "customer.subscription.updated",
        "customer.subscription.deleted",
    ):
        _save_subscription(supabase, obj, None)
    return {"received": True}
