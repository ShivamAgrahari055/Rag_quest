import "dotenv/config";
import path from "node:path";
import type { RagDocument } from "./types.ts";

export const ROOT = process.cwd();
export const DATA_DIR = path.join(ROOT, "data", "mwi_dataset");
export const SQLITE_DB = path.join(DATA_DIR, "database", "mwi_enterprise.db");
export const DOCUMENTS_DIR = path.join(DATA_DIR, "documents");
export const EMAILS_DIR = path.join(DATA_DIR, "emails");
export const SLACK_DIR = path.join(DATA_DIR, "slack");
export const LOGS_DIR = path.join(DATA_DIR, "logs");

export const EMBEDDING_MODEL = "gemini-embedding-2";
export const CHAT_MODEL = "gemini-3.1-flash-lite";

export const CHUNK_SIZE = 1000;
export const CHUNK_OVERLAP = 150;
export const TOP_K = 8;

export function getGeminiApiKey(): string {
  return process.env.GEMINI_API_KEY || "";
}

export function requireGeminiKey(): string {
  const key = getGeminiApiKey();
  if (!key) {
    throw new Error(
      "GEMINI_API_KEY is not set. Please configure GEMINI_API_KEY in Settings > Secrets or your environment."
    );
  }
  return key;
}

export function buildCitation(
  sourceType: string,
  sourceFile: string,
  extra: Record<string, unknown> = {}
): string {
  if (sourceType === "pdf") {
    const page = extra.page ?? 0;
    return `[DOC: ${sourceFile}#p${page}]`;
  }
  if (sourceType === "docx" || sourceType === "text") {
    return `[DOC: ${sourceFile}]`;
  }
  if (sourceType === "sqlite") {
    return `[SQL: ${extra.table ?? "?"}:${extra.primaryKey ?? "?"}]`;
  }
  if (sourceType === "log" || sourceType === "csv") {
    return `[LOG: ${sourceFile}:${extra.lineNumber ?? "?"}]`;
  }
  if (sourceType === "email") {
    return `[EMAIL: ${extra.emailId ?? "?"}]`;
  }
  if (sourceType === "slack") {
    return `[SLACK: ${extra.messageId ?? "?"}]`;
  }
  return sourceFile;
}

export function createDoc(
  text: string,
  sourceType: string,
  sourceFile: string,
  extra: Record<string, unknown> = {}
): RagDocument {
  return {
    pageContent: text,
    metadata: {
      sourceType,
      sourceFile,
      ...extra,
      citation: buildCitation(sourceType, sourceFile, extra),
    },
  };
}
