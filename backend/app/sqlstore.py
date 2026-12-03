"""Direct SQLite access for structured database queries.

These queries read mwi_enterprise.db directly (no ORM, no AI model) and return
results as LangChain Documents with SQL citations ([SQL: table:pk]).
"""
from __future__ import annotations

import sqlite3
import re
from typing import List
from langchain_core.documents import Document

from app.config import SQLITE_DB


def query(sql: str, params: tuple = ()) -> list:
    """Run a read-only SELECT query and return rows as dicts."""
    con = sqlite3.connect(str(SQLITE_DB))
    con.row_factory = sqlite3.Row
    try:
        cur = con.execute(sql, params)
        return [dict(r) for r in cur.fetchall()]
    finally:
        con.close()


TABLE_PK = {
    "agencies": "agency_id",
    "channel_status": "creator_id",
    "creators": "creator_id",
    "dmca_strikes": "strike_id",
    "employees": "emp_id",
    "fraud_overrides": "override_id",
    "incidents": "incident_id",
    "payouts": "payout_id",
    "projects": "project_id",
    "role_permissions": "perm_id",
    "transactions": "txn_id",
}

# ID token pattern: e.g. CR-208, EMP-001, PAY-8801, AG-01, INC-2026-008
ID_RE = re.compile(r"\b(?:CR|EMP|PAY|TXN|AG|INC|STR|OVR|PERM|VWR|PRJ)-\w+\b", re.IGNORECASE)

# Map a question keyword to a SQLite table for structured lookup.
TABLE_KEYWORDS = {
    "creators": ["creator", "handle", "tier", "kyc", "ad_split"],
    "payouts": ["payout", "net_inr", "gross_inr", "paid", "paid_at"],
    "transactions": ["transaction", "txn", "subscription", "super_crown", "viewer"],
    "employees": ["employee", "staff", "vp", "manager", "department", "emp_id"],
    "incidents": ["incident", "severity", "postmortem", "outage"],
    "agencies": ["agency", "commission"],
    "dmca_strikes": ["dmca", "copyright", "strike", "takedown"],
    "fraud_overrides": ["fraud", "override", "whitelist"],
    "projects": ["project", "target_date", "lead_emp"],
    "channel_status": ["is_live", "strike_count", "throttle"],
    "role_permissions": ["permission", "admin", "access"],
}


def rows_to_documents(rows: list, table: str) -> List[Document]:
    docs = []
    pk_col = TABLE_PK.get(table)
    for row in rows:
        pk = str(row.get(pk_col)) if pk_col else str(list(row.values())[0] if row else "?")
        text = "; ".join(f"{k}={v}" for k, v in row.items() if v is not None)
        docs.append(
            Document(
                page_content=text,
                metadata={
                    "source_type": "sqlite",
                    "source_file": "mwi_enterprise.db",
                    "table": table,
                    "primary_key": pk,
                    "citation": f"[SQL: {table}:{pk}]",
                },
            )
        )
    return docs


def find_ids(question: str) -> list:
    """Extract entity ID tokens (CR-208, EMP-001, ...) from a question."""
    return ID_RE.findall(question)
