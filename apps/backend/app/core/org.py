"""Organization (tenant) resolution for CRM routes.

Every CRM row belongs to one organization. The backend uses the
service-role key, which bypasses RLS, so tenant isolation is enforced
here: routes take an OrgContext and must scope every read and write by
``ctx.org_id``. ``crm_get`` and ``crm_query`` below do that for you.
"""

from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException
from supabase import Client

from app.core.supabase import get_supabase
from app.routers.billing import require_active_subscription

ROLES_THAT_MANAGE = {"owner", "admin"}


@dataclass
class OrgContext:
    org_id: str
    user_id: str
    role: str

    @property
    def can_manage(self) -> bool:
        return self.role in ROLES_THAT_MANAGE


def memberships(supabase: Client, user_id: str) -> list[dict]:
    result = (
        supabase.table("org_members")
        .select("org_id, role")
        .eq("user_id", user_id)
        .order("created_at")
        .execute()
    )
    return result.data or []


def require_org(
    x_org_id: str | None = Header(None),
    user=Depends(require_active_subscription),
    supabase: Client = Depends(get_supabase),
) -> OrgContext:
    rows = memberships(supabase, user.id)
    if not rows:
        raise HTTPException(status_code=409, detail="Create your company first")
    if x_org_id:
        match = next((r for r in rows if r["org_id"] == x_org_id), None)
        if match is None:
            raise HTTPException(status_code=403, detail="You are not a member of that company")
    else:
        match = rows[0]
    return OrgContext(org_id=match["org_id"], user_id=user.id, role=match["role"])


def require_manager(ctx: OrgContext = Depends(require_org)) -> OrgContext:
    if not ctx.can_manage:
        raise HTTPException(status_code=403, detail="Only an owner or admin can do that")
    return ctx


def crm_query(supabase: Client, table: str, ctx: OrgContext, columns: str = "*", **kwargs):
    return supabase.table(table).select(columns, **kwargs).eq("org_id", ctx.org_id)


def crm_get(supabase: Client, table: str, row_id: str, ctx: OrgContext, label: str) -> dict:
    result = crm_query(supabase, table, ctx).eq("id", row_id).limit(1).execute()
    if not result.data:
        raise HTTPException(status_code=404, detail=f"{label} not found")
    return result.data[0]


def log_activity(supabase: Client, ctx: OrgContext, body: str, type_: str = "system", **links):
    row = {"org_id": ctx.org_id, "type": type_, "body": body, "created_by": ctx.user_id}
    row.update({k: v for k, v in links.items() if v})
    supabase.table("activities").insert(row).execute()
