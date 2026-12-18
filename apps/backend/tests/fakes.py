"""In-memory stand-in for the supabase-py query builder, enough for the CRM routes."""

import itertools
import re
import uuid
from datetime import UTC, datetime
from types import SimpleNamespace

_clock = itertools.count()

# Column defaults from supabase/migrations that routes rely on after an insert.
DEFAULTS = {
    "estimates": {"status": "draft", "sign_token": None, "sent_at": None, "signed_name": None,
                  "signed_at": None, "deal_id": None, "valid_until": None, "notes": None},
    "deals": {"stage": "new", "closed_at": None, "expected_close": None},
    "jobs": {"status": "scheduled", "completed_at": None, "scheduled_start": None, "scheduled_end": None},
    "customers": {"status": "lead", "address": None, "lead_id": None},
}


def _now() -> str:
    # Strictly increasing timestamps so "newest first" ordering is deterministic.
    base = datetime.now(UTC).replace(microsecond=0)
    return f"{base.isoformat()[:-6]}.{next(_clock):06d}+00:00"


class FakeQuery:
    def __init__(self, db, table):
        self.db, self.table = db, table
        self.filters, self.op, self.payload = [], "select", None
        self.order_by, self.lim, self.offset, self.want_count = [], None, 0, False

    # builders
    def select(self, *_cols, count=None):
        self.want_count = count == "exact"
        return self

    def insert(self, payload):
        self.op, self.payload = "insert", payload
        return self

    def update(self, payload):
        self.op, self.payload = "update", payload
        return self

    def upsert(self, payload, on_conflict):
        self.op, self.payload, self.conflict = "upsert", payload, on_conflict
        return self

    def delete(self):
        self.op = "delete"
        return self

    def eq(self, col, value):
        self.filters.append(lambda r, c=col, v=value: r.get(c) == v)
        return self

    def in_(self, col, values):
        values = set(values)
        self.filters.append(lambda r, c=col: r.get(c) in values)
        return self

    def ilike(self, col, pattern):
        rx = re.compile("^" + re.escape(pattern).replace("%", ".*") + "$", re.IGNORECASE)
        self.filters.append(lambda r, c=col: bool(rx.match(str(r.get(c) or ""))))
        return self

    def order(self, col, desc=False):
        self.order_by.append((col, desc))
        return self

    def limit(self, n):
        self.lim = n
        return self

    def range(self, start, end):
        self.offset, self.lim = start, end - start + 1
        return self

    # execution
    def _rows(self):
        return self.db.setdefault(self.table, [])

    def _match(self, row):
        return all(f(row) for f in self.filters)

    def execute(self):
        rows = self._rows()
        if self.op == "insert":
            items = self.payload if isinstance(self.payload, list) else [self.payload]
            out = []
            for item in items:
                row = {"id": str(uuid.uuid4()), "created_at": _now(), "updated_at": _now(),
                       **DEFAULTS.get(self.table, {}), **item}
                rows.append(row)
                out.append(dict(row))
            return SimpleNamespace(data=out, count=None)
        if self.op == "upsert":
            rows[:] = [r for r in rows if r.get(self.conflict) != self.payload[self.conflict]]
            rows.append(dict(self.payload))
            return SimpleNamespace(data=[dict(self.payload)], count=None)
        if self.op == "update":
            out = []
            for row in rows:
                if self._match(row):
                    row.update(self.payload, updated_at=_now())
                    out.append(dict(row))
            return SimpleNamespace(data=out, count=None)
        if self.op == "delete":
            gone = [r for r in rows if self._match(r)]
            rows[:] = [r for r in rows if not self._match(r)]
            return SimpleNamespace(data=gone, count=None)

        found = [dict(r) for r in rows if self._match(r)]
        for col, desc in reversed(self.order_by):
            found.sort(key=lambda r, c=col: (r.get(c) is None, r.get(c) or 0), reverse=desc)
        total = len(found)
        found = found[self.offset :]
        if self.lim is not None:
            found = found[: self.lim]
        return SimpleNamespace(data=found, count=total if self.want_count else None)


class FakeSupabase:
    def __init__(self):
        self.db: dict[str, list[dict]] = {}

    def table(self, name):
        return FakeQuery(self.db, name)
