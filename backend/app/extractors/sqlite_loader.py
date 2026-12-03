"""SQLite loader - converts structured DB rows into LangChain Documents."""
from __future__ import annotations

import sqlite3
from pathlib import Path

from app.extractors.base import doc

TABLES = [
    "agencies", "channel_status", "creators", "dmca_strikes", "employees",
    "fraud_overrides", "incidents", "payouts", "projects", "role_permissions",
    "transactions",
]

# Likely primary-key column per table (used for SQL citations)
PK_COLUMNS = {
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


def load_sqlite(db_path) -> list:
    docs = []
    con = sqlite3.connect(str(db_path))
    con.row_factory = sqlite3.Row
    for table in TABLES:
        try:
            rows = con.execute(f"SELECT * FROM [{table}]").fetchall()
        except sqlite3.Error:
            continue
        for row in rows:
            row_dict = dict(row)
            pk_col = PK_COLUMNS.get(table)
            pk = row_dict.get(pk_col) if pk_col else (list(row_dict.values())[0] if row_dict else "?")
            text = "; ".join(f"{k}={v}" for k, v in row_dict.items() if v is not None)
            docs.append(
                doc(
                    text=text,
                    source_type="sqlite",
                    source_file="mwi_enterprise.db",
                    table=table,
                    primary_key=str(pk),
                )
            )
    con.close()
    return docs
