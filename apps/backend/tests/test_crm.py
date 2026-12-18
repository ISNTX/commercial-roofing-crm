from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core import auth
from app.core.config import settings
from app.core.supabase import get_supabase
from app.main import app
from tests.fakes import FakeSupabase

OWNER = SimpleNamespace(id="user-owner", email="owner@roofco.example")
TEAMMATE = SimpleNamespace(id="user-teammate", email="crew@roofco.example")
RIVAL = SimpleNamespace(id="user-rival", email="owner@rival.example")


@pytest.fixture
def env(monkeypatch):
    db = FakeSupabase()
    current = {"user": OWNER}
    app.dependency_overrides[auth.require_user] = lambda: current["user"]
    app.dependency_overrides[get_supabase] = lambda: db
    monkeypatch.setattr(settings, "billing_required", False)
    client = TestClient(app)

    def as_user(user):
        current["user"] = user
        return client

    yield SimpleNamespace(client=client, db=db, as_user=as_user)
    app.dependency_overrides.clear()


def make_org(env, user=OWNER, name="Alamo Roofing"):
    r = env.as_user(user).post("/orgs", json={"name": name})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def make_customer(env, **extra):
    body = {"name": "Dana Ruiz", "phone": "210-555-0100", "address": "12 Oak St", **extra}
    r = env.client.post("/customers", json=body)
    assert r.status_code == 201, r.text
    return r.json()


ITEMS = [
    {"description": "Tear-off and re-roof, 30-year shingles", "quantity": 2, "unit_price": 4500},
    {"description": "Ridge vent", "quantity": 1, "unit_price": 350.5},
]


def make_estimate(env, customer_id, deal_id=None, items=ITEMS):
    r = env.client.post(
        "/estimates",
        json={"customer_id": customer_id, "deal_id": deal_id, "title": "Full re-roof",
              "tax_rate": 0.0825, "items": items},
    )
    assert r.status_code == 201, r.text
    return r.json()


def test_crm_needs_a_company_and_only_one_per_person(env):
    c = env.as_user(OWNER)
    assert c.get("/customers").status_code == 409
    assert c.get("/orgs/me").json() == {"orgs": []}
    org_id = make_org(env)
    assert c.post("/orgs", json={"name": "Second"}).status_code == 409
    assert c.get("/orgs/me").json()["orgs"] == [{"id": org_id, "name": "Alamo Roofing", "role": "owner"}]
    assert c.get("/customers").json()["total"] == 0


def test_companies_cannot_see_each_others_data(env):
    org_a = make_org(env)
    customer = make_customer(env)
    make_org(env, RIVAL, "Rival Roofing")
    rival = env.as_user(RIVAL)
    assert rival.get("/customers").json()["total"] == 0
    assert rival.get(f"/customers/{customer['id']}").status_code == 404
    assert rival.patch(f"/customers/{customer['id']}", json={"name": "x"}).status_code == 404
    assert rival.post("/deals", json={"customer_id": customer["id"], "title": "steal"}).status_code == 404
    assert rival.get("/customers", headers={"x-org-id": org_a}).status_code == 403


def test_customer_search_status_history_and_delete_rights(env):
    org_id = make_org(env)
    dana = make_customer(env)
    make_customer(env, name="Lee Ortiz", email="lee@example.com")
    c = env.client
    assert c.post("/customers", json={"name": "Bad", "email": "not-an-email"}).status_code == 422
    found = c.get("/customers", params={"q": "ort"}).json()
    assert [x["name"] for x in found["items"]] == ["Lee Ortiz"]

    assert c.patch(f"/customers/{dana['id']}", json={"status": "prospect"}).json()["status"] == "prospect"
    detail = c.get(f"/customers/{dana['id']}").json()
    assert detail["activities"][0]["body"] == "Status changed from lead to prospect"

    env.db.db["org_members"].append({"org_id": org_id, "user_id": TEAMMATE.id, "role": "member",
                                     "created_at": "z"})
    assert env.as_user(TEAMMATE).delete(f"/customers/{dana['id']}").status_code == 403
    assert env.as_user(OWNER).delete(f"/customers/{dana['id']}").status_code == 204
    assert c.get(f"/customers/{dana['id']}").status_code == 404


def test_permit_lead_becomes_a_customer_once(env):
    make_org(env)
    env.db.db["leads"] = [{"id": "lead-1", "source": "san_antonio_permits", "address": "500 Main St",
                           "city": "San Antonio", "state": "TX", "zip": "78205",
                           "contact_name": None, "contact_phone": "210-555-0199"}]
    first = env.client.post("/customers/from-lead/lead-1")
    assert first.status_code == 201
    body = first.json()
    assert body["name"] == "500 Main St" and body["source"] == "permit:san_antonio_permits"
    assert env.client.post("/customers/from-lead/lead-1").json()["id"] == body["id"]
    assert env.client.post("/customers/from-lead/missing").status_code == 404


def test_deal_stage_moves_are_logged_and_closed(env):
    make_org(env)
    customer = make_customer(env)
    c = env.client
    deal = c.post("/deals", json={"customer_id": customer["id"], "title": "Hail claim re-roof",
                                  "value": 18500, "expected_close": "2027-01-15"}).json()
    assert deal["stage"] == "new" and deal["expected_close"] == "2027-01-15"
    moved = c.patch(f"/deals/{deal['id']}", json={"stage": "inspection"}).json()
    assert moved["stage"] == "inspection" and moved["closed_at"] is None
    won = c.patch(f"/deals/{deal['id']}", json={"stage": "won"}).json()
    assert won["closed_at"] is not None
    board = c.get("/deals").json()
    assert board["stages"][0] == "new" and board["items"][0]["customer_name"] == "Dana Ruiz"
    bodies = [a["body"] for a in c.get(f"/customers/{customer['id']}").json()["activities"]]
    assert "Deal moved from inspection to won" in bodies and "Deal moved from new to inspection" in bodies


def test_estimate_totals_numbering_and_draft_only_edits(env):
    make_org(env)
    customer = make_customer(env)
    est = make_estimate(env, customer["id"])
    assert est["number"] == 1001
    assert (est["subtotal"], est["tax"], est["total"]) == (9350.5, 771.42, 10121.92)
    assert [i["amount"] for i in est["items"]] == [9000.0, 350.5]
    assert make_estimate(env, customer["id"])["number"] == 1002

    edited = env.client.patch(f"/estimates/{est['id']}", json={"tax_rate": 0}).json()
    assert edited["total"] == 9350.5 and len(edited["items"]) == 2
    edited = env.client.patch(f"/estimates/{est['id']}", json={"items": ITEMS[:1]}).json()
    assert edited["total"] == 9000.0 and len(env.db.db["estimate_items"]) == 3  # 1 here + 2 on #1002

    empty = make_estimate(env, customer["id"], items=[])
    assert env.client.post(f"/estimates/{empty['id']}/send").status_code == 422
    env.client.post(f"/estimates/{est['id']}/send")
    assert env.client.patch(f"/estimates/{est['id']}", json={"title": "x"}).status_code == 409
    listed = env.client.get("/estimates").json()["items"]
    assert all("sign_token" not in e for e in listed)


def test_customer_signs_online_and_it_becomes_a_job(env):
    make_org(env)
    customer = make_customer(env)
    deal = env.client.post("/deals", json={"customer_id": customer["id"], "title": "Re-roof",
                                           "value": 10000}).json()
    est = make_estimate(env, customer["id"], deal_id=deal["id"])
    assert env.client.get(f"/public/estimates/{'x' * 40}").status_code == 404
    assert env.client.post(f"/estimates/{est['id']}/job").status_code == 409

    token = env.client.post(f"/estimates/{est['id']}/send").json()["sign_token"]
    assert env.db.db["deals"][0]["stage"] == "estimate_sent"

    public = env.client.get(f"/public/estimates/{token}").json()
    assert public["company"] == "Alamo Roofing" and public["total"] == 10121.92
    assert "org_id" not in public and "sign_token" not in public and len(public["items"]) == 2

    signed = env.client.post(f"/public/estimates/{token}/respond", json={"name": "Dana Ruiz", "accept": True})
    assert signed.json() == {"status": "accepted"}
    again = env.client.post(f"/public/estimates/{token}/respond", json={"name": "Dana Ruiz", "accept": False})
    assert again.status_code == 409
    assert env.db.db["deals"][0]["stage"] == "won"
    assert env.client.get(f"/customers/{customer['id']}").json()["status"] == "customer"

    job = env.client.post(f"/estimates/{est['id']}/job")
    assert job.status_code == 201 and job.json()["contract_value"] == 10121.92
    assert job.json()["address"] == "12 Oak St"
    assert env.client.post(f"/estimates/{est['id']}/job").json()["id"] == job.json()["id"]


def test_declined_estimate_loses_the_deal(env):
    make_org(env)
    customer = make_customer(env)
    deal = env.client.post("/deals", json={"customer_id": customer["id"], "title": "Repair"}).json()
    est = make_estimate(env, customer["id"], deal_id=deal["id"])
    token = env.client.post(f"/estimates/{est['id']}/send").json()["sign_token"]
    env.client.post(f"/public/estimates/{token}/respond", json={"name": "Dana Ruiz", "accept": False})
    assert env.db.db["deals"][0]["stage"] == "lost"
    assert env.client.get(f"/customers/{customer['id']}").json()["status"] == "lead"


def test_jobs_schedule_complete_and_summary(env):
    make_org(env)
    customer = make_customer(env)
    c = env.client
    bad = c.post("/jobs", json={"customer_id": customer["id"], "title": "Re-roof",
                                "scheduled_start": "2027-01-10T14:00:00Z",
                                "scheduled_end": "2027-01-09T14:00:00Z"})
    assert bad.status_code == 422
    job = c.post("/jobs", json={"customer_id": customer["id"], "title": "Re-roof", "contract_value": 12000,
                                "scheduled_start": "2027-01-10T14:00:00Z"}).json()
    assert job["address"] == "12 Oak St"
    done = c.patch(f"/jobs/{job['id']}", json={"status": "completed"}).json()
    assert done["completed_at"] is not None
    assert c.get("/jobs").json()["items"][0]["customer_name"] == "Dana Ruiz"
    c.post("/deals", json={"customer_id": customer["id"], "title": "Gutters", "value": 2000,
                           "stage": "estimate_sent"})
    s = c.get("/orgs/summary").json()
    assert s["customers"] == {"customer": 1}
    assert s["pipeline_value"] == 2000 and s["weighted_pipeline"] == 1200
    assert s["jobs"] == {"completed": 1} and s["booked_job_value"] == 12000


def test_notes_attach_to_the_timeline(env):
    make_org(env)
    customer = make_customer(env)
    r = env.client.post("/activities", json={"customer_id": customer["id"], "type": "call",
                                             "body": "Left voicemail about inspection"})
    assert r.status_code == 201
    items = env.client.get("/activities", params={"customer_id": customer["id"]}).json()["items"]
    assert items[0]["body"] == "Left voicemail about inspection"
    assert env.client.post("/activities", json={"customer_id": "nope", "body": "x"}).status_code == 404


def test_crm_follows_the_paywall_switch(env, monkeypatch):
    make_org(env)
    monkeypatch.setattr(settings, "billing_required", True)
    assert env.client.get("/customers").status_code == 402
