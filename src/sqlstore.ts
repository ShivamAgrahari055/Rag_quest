import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createDoc, SQLITE_DB } from "./config.ts";
import type { RagDocument } from "./types.ts";

export const TABLE_PK: Record<string, string> = {
  agencies: "agency_id",
  channel_status: "creator_id",
  creators: "creator_id",
  dmca_strikes: "strike_id",
  employees: "emp_id",
  fraud_overrides: "override_id",
  incidents: "incident_id",
  payouts: "payout_id",
  projects: "project_id",
  role_permissions: "perm_id",
  transactions: "txn_id",
};

export const TABLE_KEYWORDS: Record<string, string[]> = {
  creators: ["creator", "handle", "tier", "kyc", "ad_split"],
  payouts: ["payout", "net_inr", "gross_inr", "paid", "paid_at"],
  transactions: ["transaction", "txn", "subscription", "super_crown", "viewer"],
  employees: ["employee", "staff", "vp", "manager", "department", "emp_id"],
  incidents: ["incident", "severity", "postmortem", "outage"],
  agencies: ["agency", "commission"],
  dmca_strikes: ["dmca", "copyright", "strike", "takedown"],
  fraud_overrides: ["fraud", "override", "whitelist"],
  projects: ["project", "target_date", "lead_emp"],
  channel_status: ["is_live", "strike_count", "throttle"],
  role_permissions: ["permission", "admin", "access"],
};

const ID_PREFIX_TABLES: Record<string, string[]> = {
  CR: ["creators", "channel_status", "payouts", "dmca_strikes"],
  EMP: ["employees"],
  PAY: ["payouts"],
  TXN: ["transactions"],
  AG: ["agencies"],
  INC: ["incidents"],
  STR: ["dmca_strikes"],
  OVR: ["fraud_overrides"],
  PERM: ["role_permissions"],
  PRJ: ["projects"],
};

const ID_RE = /\b(?:CR|EMP|PAY|TXN|AG|INC|STR|OVR|PERM|VWR|PRJ)-\w+\b/gi;

export function findIds(question: string): string[] {
  return question.match(ID_RE) ?? [];
}

export function querySql(sql: string, params: Array<string | number> = []): Record<string, unknown>[] {
  if (!fs.existsSync(SQLITE_DB)) return [];
  const db = new DatabaseSync(SQLITE_DB, { readOnly: true });
  try {
    const stmt = db.prepare(sql);
    const rows = stmt.all(...params) as Record<string, unknown>[];
    return rows.map((r) => ({ ...r }));
  } finally {
    db.close();
  }
}

export function rowsToDocuments(rows: Record<string, unknown>[], table: string): RagDocument[] {
  const pkCol = TABLE_PK[table];
  return rows.map((row) => {
    const firstVal = Object.values(row)[0];
    const pk = String((pkCol ? row[pkCol] : firstVal) ?? "?");
    const text = Object.entries(row)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    return createDoc(text, "sqlite", "mwi_enterprise.db", {
      table,
      primaryKey: pk,
    });
  });
}

export function sqliteLookup(question: string, keywords: string[]): RagDocument[] {
  if (!fs.existsSync(SQLITE_DB)) return [];

  const qLower = question.toLowerCase();
  const matchedTables = new Set<string>();

  for (const [table, kws] of Object.entries(TABLE_KEYWORDS)) {
    if (kws.some((k) => qLower.includes(k))) {
      matchedTables.add(table);
    }
  }

  const ids = findIds(question);
  for (const token of ids) {
    const prefix = token.split("-")[0]?.toUpperCase();
    const mapped = ID_PREFIX_TABLES[prefix];
    if (mapped) {
      for (const t of mapped) matchedTables.add(t);
    }
  }

  if (matchedTables.size === 0) return [];

  const docs: RagDocument[] = [];
  const seenKeys = new Set<string>();

  const addDocs = (items: RagDocument[]) => {
    for (const d of items) {
      if (!seenKeys.has(d.metadata.citation)) {
        seenKeys.add(d.metadata.citation);
        docs.push(d);
      }
    }
  };

  for (const table of matchedTables) {
    const pkCol = TABLE_PK[table];
    if (!pkCol) continue;

    if (ids.length > 0) {
      for (const token of ids.slice(0, 5)) {
        try {
          const rows = querySql(`SELECT * FROM [${table}] WHERE UPPER([${pkCol}]) = UPPER(?)`, [token]);
          addDocs(rowsToDocuments(rows, table));
        } catch {
          // ignore table/column mismatch
        }
      }
      // Also check creator_id foreign key on payouts/dmca_strikes/transactions if a CR-* id was provided
      if (ids.some((id) => id.toUpperCase().startsWith("CR-")) && table !== "creators" && table !== "channel_status") {
        for (const token of ids.filter((id) => id.toUpperCase().startsWith("CR-")).slice(0, 3)) {
          try {
            const rows = querySql(`SELECT * FROM [${table}] WHERE UPPER([creator_id]) = UPPER(?) LIMIT 5`, [token]);
            addDocs(rowsToDocuments(rows, table));
          } catch {
            // table may not have creator_id column
          }
        }
      }
    } else {
      try {
        const allRows = querySql(`SELECT * FROM [${table}]`);
        if (keywords.length > 0) {
          const filtered = allRows.filter((row) => {
            const rowStr = Object.values(row)
              .filter((v) => v !== null && v !== undefined)
              .join(" ")
              .toLowerCase();
            return keywords.some((kw) => rowStr.includes(kw.toLowerCase()));
          });
          addDocs(rowsToDocuments((filtered.length > 0 ? filtered : allRows).slice(0, 8), table));
        } else {
          addDocs(rowsToDocuments(allRows.slice(0, 5), table));
        }
      } catch {
        // ignore query error
      }
    }
  }

  return docs;
}
