import json
from types import SimpleNamespace

import pytest
import stripe
from fastapi.testclient import TestClient

from app.core import auth
from app.core.config import Settings, settings
from app.core.supabase import get_supabase
from app.main import app

USER = SimpleNamespace(id="user-1", email="owner@roofco.example")
WEBHOOK_SECRET = "whsec_test"


class FakeTable:
    def __init__(self, db, name):
        self.db, self.name, self.filters = db, name, []

    def select(self, *_):
        return self

    def eq(self, col, value):
        self.filters.append((col, value))
        return self

    def order(self, *_, **__):
        return self

    def limit(self, *_):
        return self

    def upsert(self, row, on_conflict):
        rows = self.db.setdefault(self.name, [])
        rows[:] = [r for r in rows if r[on_conflict] != row[on_conflict]] + [row]
        return self

    def execute(self):
        rows = [r for r in self.db.get(self.name, []) if all(r.get(c) == v for c, v in self.filters)]
        return SimpleNamespace(data=rows)


class FakeSupabase:
    def __init__(self):
        self.db = {}

    def table(self, name):
        return FakeTable(self.db, name)


@pytest.fixture
def client(monkeypatch):
    db = FakeSupabase()
    app.dependency_overrides[auth.require_user] = lambda: USER
    app.dependency_overrides[get_supabase] = lambda: db
    monkeypatch.setattr(settings, "stripe_secret_key", "sk_test_x")
    monkeypatch.setattr(settings, "stripe_webhook_secret", WEBHOOK_SECRET)
    monkeypatch.setattr(settings, "billing_required", False)
    yield TestClient(app), db
    app.dependency_overrides.clear()


def signed(payload: dict):
    body = json.dumps(payload)
    ts = 1797119000
    sig = stripe.WebhookSignature._compute_signature(f"{ts}.{body}", WEBHOOK_SECRET)
    return body, {"stripe-signature": f"t={ts},v1={sig}", "content-type": "application/json"}


def test_checkout_uses_both_prices_by_lookup_key(client, monkeypatch):
    c, _ = client
    created = {}
    monkeypatch.setattr(
        stripe.Price,
        "list",
        lambda **kw: SimpleNamespace(data=[
            SimpleNamespace(lookup_key="isntx_roofleads_pro_monthly", id="price_month"),
            SimpleNamespace(lookup_key="isntx_roofleads_pro_setup", id="price_setup"),
        ]),
    )
    monkeypatch.setattr(
        stripe.checkout.Session, "create", lambda **kw: created.update(kw) or SimpleNamespace(url="https://checkout")
    )
    r = c.post("/billing/checkout")
    assert r.status_code == 200 and r.json() == {"url": "https://checkout"}
    assert created["mode"] == "subscription"
    assert [i["price"] for i in created["line_items"]] == ["price_month", "price_setup"]
    assert created["client_reference_id"] == "user-1"
    assert created["customer_email"] == USER.email


def test_webhook_rejects_a_bad_signature(client):
    c, _ = client
    r = c.post("/billing/webhook", content=b"{}", headers={"stripe-signature": "t=1,v1=bad"})
    assert r.status_code == 400


def test_subscription_events_unlock_and_lock_leads(client, monkeypatch):
    c, db = client
    monkeypatch.setattr(settings, "billing_required", True)
    monkeypatch.setattr(stripe.WebhookSignature, "verify_header", lambda *a, **k: True)
    assert c.get("/leads").status_code == 402

    sub = {"id": "sub_1", "customer": "cus_1", "status": "active", "metadata": {"user_id": "user-1"},
           "items": {"data": [{"current_period_end": 1799711000}]}}
    body, headers = signed({"id": "evt_1", "type": "customer.subscription.created", "data": {"object": sub}})
    assert c.post("/billing/webhook", content=body, headers=headers).status_code == 200
    status = c.get("/billing/status").json()
    assert status["active"] is True and status["current_period_end"].startswith("2027-")

    cancelled = {**sub, "status": "canceled"}
    body, headers = signed({"id": "evt_2", "type": "customer.subscription.deleted", "data": {"object": cancelled}})
    c.post("/billing/webhook", content=body, headers=headers)
    assert len(db.db["subscriptions"]) == 1
    assert c.get("/billing/status").json()["active"] is False
    assert c.get("/leads").status_code == 402


def test_checkout_without_stripe_key_says_billing_is_off(client, monkeypatch):
    c, _ = client
    monkeypatch.setattr(settings, "stripe_secret_key", "")
    assert c.post("/billing/checkout").status_code == 503


def test_gate_is_off_by_default():
    assert Settings(_env_file=None).billing_required is False
