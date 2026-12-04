import { generateAnswer } from "./gemini.ts";
import { retrieve } from "./retriever.ts";
import type { RagDocument } from "./types.ts";

export interface RagGraphResult {
  question: string;
  retrieved: RagDocument[];
  context: string;
  citations: string[];
  answer: string;
}

function processNode(docs: RagDocument[]): { context: string; citations: string[] } {
  const parts: string[] = [];
  const citations: string[] = [];
  const seen = new Set<string>();

  for (const d of docs) {
    const cite = d.metadata.citation || d.metadata.sourceFile || "unknown";
    parts.push(`Source: ${cite}\n${d.pageContent}`);
    if (!seen.has(cite)) {
      seen.add(cite);
      citations.push(cite);
    }
  }

  const context = parts.length > 0 ? parts.join("\n\n---\n\n") : "No relevant sources found.";
  return { context, citations };
}

export async function runRagGraph(question: string): Promise<RagGraphResult> {
  // Node 1: Retrieve
  const retrieved = await retrieve(question);

  // Node 2: Process
  const { context, citations } = processNode(retrieved);

  // Node 3: Answer
  const prompt =
    "You are a helpful investigative assistant answering questions about Media Wave Interactive (MWI).\n" +
    "Answer using ONLY the provided context sources. Do not use any prior conversation or invent facts.\n" +
    "If the answer cannot be determined from the context, reply exactly with:\n" +
    "Insufficient evidence found in the dataset.\n\n" +
    `Question: ${question}\n\n` +
    `Context:\n${context}\n\n` +
    "Format your response in this exact clean structure:\n" +
    "Answer:\n" +
    "- **<Key Topic / Field>:** <concise factual summary; use `backticks` for exact IDs, URIs, filenames, ACL/status values, and SQL column values; use bold for policy/document titles and *italics* for section titles. Do NOT put bracketed citation tags like [DOC: ...] or [EMAIL: ...] inside the Answer bullets.>\n" +
    "  - `<sub-item>` — <sub-detail with exact sizes/counts/metadata when listing files or multiple sub-items under a parent bullet>\n" +
    "- **<Next Key Topic / Field>:** <include violated policy/standard name and section, amounts, approvers, or root cause if present in Context>\n\n" +
    "Supporting Evidence:\n" +
    "Group ALL relevant supporting sources from Context into concise category bullets (include Policy Document, SQLite Database, Cloud Audit Log, Slack & Emails / Emails / Slack Logs whenever present in Context):\n" +
    "- <Source Category>: <cite exact filenames with page numbers like `File.pdf` (#p2), SQLite `table:pk` records with key column values, exact log filenames with line numbers/ranges & request counts (e.g., line 7108, lines 7219–7268), and exact email/Slack IDs (`SL-0318`, `EM-0041`) summarizing what each establishes.>\n";

  const answer = await generateAnswer(prompt);

  return {
    question,
    retrieved,
    context,
    citations,
    answer,
  };
}
