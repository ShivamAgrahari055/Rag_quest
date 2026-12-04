import fs from "node:fs";
import path from "node:path";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import mammoth from "mammoth";
import { parse as parseCsv } from "csv-parse/sync";
import {
  createDoc,
  DOCUMENTS_DIR,
  EMAILS_DIR,
  LOGS_DIR,
  SLACK_DIR,
  TOP_K,
} from "./config.ts";
import { chunkDocuments } from "./chunker.ts";
import { ensureDataset } from "./dataset.ts";
import { sqliteLookup } from "./sqlstore.ts";
import { inMemoryVectorSearch } from "./vectorstore.ts";
import type { RagDocument } from "./types.ts";

const STOP_WORDS = new Set([
  "the","and","or","for","with","from","that","this","these","those",
  "have","has","had","been","were","was","are","is","am","be","do",
  "does","did","will","would","could","should","may","might","must",
  "shall","can","need","want","like","just","only","also","even",
  "still","then","than","such","both","each","few","more","most",
  "other","some","any","all","no","not","nor","own","same","so",
  "too","very","your","you","we","they","them","their","our","us",
  "my","me","i","a","an","in","on","at","by","to","of","as","if",
  "but","what","who","when","where","which","whose","whom","how",
  "why","tell","give","show","list","find","search","look","get",
  "it","its","per","via","out","into","onto","about","over","under",
  "between","caused","cause","yet",
]);

const ID_TOKEN_RE = /\b(?:CR|EMP|PAY|TXN|AG|INC|STR|OVR|PERM|VWR|PRJ|HDFC|AAG|EM|SL|STD)-\w+\b/gi;
const S3_BUCKET_RE = /s3:\/\/([a-z0-9._-]+)/gi;
const FILENAME_RE = /\b[\w.-]+\.(?:tar\.gz|csv|pdf|docx|json|log)\b/gi;
const IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const AMOUNT_RE = /\b\d[\d,]*(?:\.\d+)?\b/g;

export function extractQuestionKeywords(question: string): string[] {
  const keywords: string[] = [];
  keywords.push(...(question.match(ID_TOKEN_RE) ?? []));
  keywords.push(...(question.match(AMOUNT_RE) ?? []));
  const words = question.toLowerCase().match(/\b[a-z0-9]{2,}\b/g) ?? [];
  const filteredWords = words.filter((w) => !STOP_WORDS.has(w)).slice(0, 14);
  keywords.push(...filteredWords);

  const seen = new Set<string>();
  const result: string[] = [];
  for (const kw of keywords) {
    const kl = kw.toLowerCase();
    if (!seen.has(kl) && kl.length >= 2) {
      seen.add(kl);
      result.push(kw);
    }
  }
  return result;
}

function extractSecondHopTokens(docs: RagDocument[], existingKeywords: string[]): string[] {
  const existing = new Set(existingKeywords.map((k) => k.toLowerCase()));
  const discovered: string[] = [];
  const addToken = (tok: string) => {
    const clean = tok.trim();
    const low = clean.toLowerCase();
    if (clean.length >= 4 && !existing.has(low)) {
      existing.add(low);
      discovered.push(clean);
    }
  };

  // Sample top docs across each category so PDFs don't hide Email/Slack entities
  const sample: RagDocument[] = [];
  const cats: Array<(st: string) => boolean> = [
    (st) => st === "email" || st === "email_attachment",
    (st) => st === "slack",
    (st) => st === "sqlite",
    (st) => st === "pdf" || st === "docx" || st === "text",
    (st) => st === "log" || st === "csv",
  ];
  for (const pred of cats) {
    sample.push(...docs.filter((d) => pred(d.metadata.sourceType)).slice(0, 4));
  }

  for (const d of sample) {
    const text = d.pageContent;
    for (const m of text.matchAll(S3_BUCKET_RE)) {
      if (m[1]) addToken(m[1]);
    }
    for (const m of text.match(ID_TOKEN_RE) ?? []) {
      // Skip employee/email/slack IDs in second-hop unless explicitly needed, to avoid matching hundreds of unrelated logs
      if (/^(?:EMP|EM|SL)-/i.test(m)) continue;
      addToken(m);
    }
    for (const m of text.match(FILENAME_RE) ?? []) {
      addToken(m);
    }
    for (const m of text.match(IP_RE) ?? []) {
      if (!m.startsWith("10.")) addToken(m);
    }
  }

  return discovered.slice(0, 16);
}

function countKeywordMatches(text: string, keywords: string[]): number {
  if (keywords.length === 0) return 0;
  const tl = text.toLowerCase();
  let score = 0;
  for (const kw of keywords) {
    if (tl.includes(kw.toLowerCase())) {
      const isSpecific =
        ID_TOKEN_RE.test(kw) ||
        kw.includes("-") ||
        kw.includes(".") ||
        kw.includes("_");
      ID_TOKEN_RE.lastIndex = 0;
      score += isSpecific ? 4 : 1;
    }
  }
  return score;
}

function textMatches(text: string, keywords: string[]): boolean {
  return countKeywordMatches(text, keywords) > 0;
}

async function loadAllPdfPages(): Promise<RagDocument[]> {
  if (!fs.existsSync(DOCUMENTS_DIR)) return [];
  const files = fs
    .readdirSync(DOCUMENTS_DIR)
    .filter((f) => f.toLowerCase().endsWith(".pdf"))
    .sort();

  const docs: RagDocument[] = [];
  for (const file of files) {
    const fullPath = path.join(DOCUMENTS_DIR, file);
    try {
      const data = new Uint8Array(fs.readFileSync(fullPath));
      const loadingTask = pdfjsLib.getDocument({
        data,
        verbosity: 0,
        useSystemFonts: true,
      });
      const pdf = await loadingTask.promise;
      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (text) {
          docs.push(
            createDoc(text, "pdf", file, {
              page: pageNum,
              sourcePath: fullPath,
            })
          );
        }
      }
      await pdf.cleanup();
      await loadingTask.destroy();
    } catch {
      // skip unreadable PDF
    }
  }
  return docs;
}

async function loadAllDocx(): Promise<RagDocument[]> {
  if (!fs.existsSync(DOCUMENTS_DIR)) return [];
  const files = fs
    .readdirSync(DOCUMENTS_DIR)
    .filter((f) => f.toLowerCase().endsWith(".docx"))
    .sort();

  const docs: RagDocument[] = [];
  for (const file of files) {
    const fullPath = path.join(DOCUMENTS_DIR, file);
    try {
      const res = await mammoth.extractRawText({ path: fullPath });
      const text = (res.value ?? "").trim();
      if (text) {
        docs.push(createDoc(text, "docx", file));
      }
    } catch {
      // skip unreadable DOCX
    }
  }
  return docs;
}

function loadAllTextDocs(): RagDocument[] {
  if (!fs.existsSync(DOCUMENTS_DIR)) return [];
  const files = fs
    .readdirSync(DOCUMENTS_DIR)
    .filter((f) => {
      const lower = f.toLowerCase();
      return lower.endsWith(".md") || lower.endsWith(".txt");
    })
    .sort();

  const docs: RagDocument[] = [];
  for (const file of files) {
    const fullPath = path.join(DOCUMENTS_DIR, file);
    try {
      const text = fs.readFileSync(fullPath, "utf-8").trim();
      if (text) {
        docs.push(createDoc(text, "text", file));
      }
    } catch {
      // ignore
    }
  }
  return docs;
}

function extractMatchingCsv(keywords: string[]): RagDocument[] {
  if (!fs.existsSync(LOGS_DIR)) return [];
  const files = fs
    .readdirSync(LOGS_DIR)
    .filter((f) => f.toLowerCase().endsWith(".csv"))
    .sort();

  const docs: RagDocument[] = [];
  for (const file of files) {
    const fullPath = path.join(LOGS_DIR, file);
    try {
      const raw = fs.readFileSync(fullPath, "utf-8");
      const rows = parseCsv(raw, {
        columns: true,
        skip_empty_lines: true,
        relax_column_count: true,
      }) as Record<string, string>[];

      rows.forEach((row, idx) => {
        const lineNum = idx + 2;
        const text = Object.entries(row)
          .filter(([, v]) => v !== undefined && v !== null)
          .map(([k, v]) => `${k}=${v}`)
          .join("; ");
        if (textMatches(text, keywords)) {
          docs.push(
            createDoc(text, "csv", file, {
              lineNumber: lineNum,
              rowIndex: lineNum - 1,
            })
          );
        }
      });
    } catch {
      // skip malformed CSV
    }
  }
  return docs;
}

interface EmailRecord {
  email_id?: string;
  thread_id?: string;
  sender?: string;
  recipients?: string[];
  cc?: string[];
  timestamp_utc?: string;
  subject?: string;
  body?: string;
}

function extractMatchingEmails(keywords: string[]): RagDocument[] {
  const docs: RagDocument[] = [];
  const emailsPath = path.join(EMAILS_DIR, "emails.json");

  if (fs.existsSync(emailsPath)) {
    try {
      const emails = JSON.parse(fs.readFileSync(emailsPath, "utf-8")) as EmailRecord[];
      for (const email of emails) {
        const text =
          `Email ID: ${email.email_id ?? "?"}\n` +
          `Subject: ${email.subject ?? ""}\n` +
          `From: ${email.sender ?? ""}\n` +
          `To: ${(email.recipients ?? []).join(", ")}\n` +
          `CC: ${(email.cc ?? []).join(", ")}\n` +
          `Date: ${email.timestamp_utc ?? ""}\n\n` +
          `${email.body ?? ""}`;

        if (textMatches(text, keywords)) {
          docs.push(
            createDoc(text, "email", "emails.json", {
              emailId: email.email_id ?? "?",
              threadId: email.thread_id,
              sender: email.sender,
              recipients: email.recipients,
              timestampUtc: email.timestamp_utc,
            })
          );
        }
      }
    } catch {
      // ignore
    }
  }

  const attDir = path.join(EMAILS_DIR, "attachments");
  if (fs.existsSync(attDir)) {
    const files = fs.readdirSync(attDir).sort();
    for (const file of files) {
      const fullPath = path.join(attDir, file);
      if (fs.statSync(fullPath).isFile()) {
        const text = fs.readFileSync(fullPath, "utf-8");
        if (textMatches(text, keywords)) {
          docs.push(
            createDoc(text, "email_attachment", file, {
              emailId: "ATTACHMENT",
            })
          );
        }
      }
    }
  }

  return docs;
}

interface SlackUser {
  user_id?: string;
  display_name?: string;
  name?: string;
  role?: string;
  department?: string;
  email?: string;
  emp_id?: string;
  is_admin?: boolean;
}

interface SlackChannel {
  channel_id?: string;
  name?: string;
  topic?: string;
  purpose?: string;
  member_user_ids?: string[];
  is_private?: boolean;
}

interface SlackMessage {
  message_id?: string;
  channel_id?: string;
  channel_name?: string;
  user_id?: string;
  emp_id?: string;
  timestamp_utc?: string;
  text?: string;
}

function extractMatchingSlack(keywords: string[]): RagDocument[] {
  const docs: RagDocument[] = [];

  const usersPath = path.join(SLACK_DIR, "users.json");
  if (fs.existsSync(usersPath)) {
    try {
      const users = JSON.parse(fs.readFileSync(usersPath, "utf-8")) as SlackUser[];
      for (const u of users) {
        const text =
          `Slack user ${u.display_name ?? ""} (${u.name ?? ""}) - ` +
          `${u.role ?? ""} in ${u.department ?? ""} - ${u.email ?? ""}`;
        if (textMatches(text, keywords)) {
          docs.push(
            createDoc(text, "slack", "users.json", {
              messageId: u.user_id,
              userId: u.user_id,
              empId: u.emp_id,
              role: u.role,
              department: u.department,
              isAdmin: u.is_admin,
            })
          );
        }
      }
    } catch {
      // ignore
    }
  }

  const channelsPath = path.join(SLACK_DIR, "channels.json");
  if (fs.existsSync(channelsPath)) {
    try {
      const channels = JSON.parse(fs.readFileSync(channelsPath, "utf-8")) as SlackChannel[];
      for (const c of channels) {
        const text =
          `Channel #${c.name ?? ""}: ${c.topic ?? ""}. ` +
          `Purpose: ${c.purpose ?? ""}. Members: ${(c.member_user_ids ?? []).length}`;
        if (textMatches(text, keywords)) {
          docs.push(
            createDoc(text, "slack", "channels.json", {
              messageId: c.channel_id,
              channelId: c.channel_id,
              channelName: c.name,
              isPrivate: c.is_private,
            })
          );
        }
      }
    } catch {
      // ignore
    }
  }

  const messagesPath = path.join(SLACK_DIR, "messages.json");
  if (fs.existsSync(messagesPath)) {
    try {
      const messages = JSON.parse(fs.readFileSync(messagesPath, "utf-8")) as SlackMessage[];
      for (const m of messages) {
        const text =
          `Slack ${m.message_id ?? "?"} [${m.timestamp_utc ?? ""}] ${m.user_id ?? ""} (${m.emp_id ?? ""}) ` +
          `in ${m.channel_name ?? ""}: ${m.text ?? ""}`;
        if (textMatches(text, keywords)) {
          docs.push(
            createDoc(text, "slack", "messages.json", {
              messageId: m.message_id,
              channelId: m.channel_id,
              channelName: m.channel_name,
              userId: m.user_id,
              empId: m.emp_id,
              timestampUtc: m.timestamp_utc,
            })
          );
        }
      }
    } catch {
      // ignore
    }
  }

  return docs;
}

interface MatchedLogEntry {
  file: string;
  lineNumber: number;
  text: string;
  action?: string;
  resource?: string;
}

function summarizeLogEntries(entries: MatchedLogEntry[]): RagDocument[] {
  if (entries.length <= 1) return [];

  const byFile = new Map<string, MatchedLogEntry[]>();
  for (const e of entries) {
    const arr = byFile.get(e.file) ?? [];
    arr.push(e);
    byFile.set(e.file, arr);
  }

  const summaries: RagDocument[] = [];
  for (const [file, list] of byFile.entries()) {
    if (list.length < 3) continue;

    const actionGroups = new Map<string, MatchedLogEntry[]>();
    for (const item of list) {
      const bucketMatch = item.resource?.match(/^(s3:\/\/[^/]+)/);
      const bucket = bucketMatch ? ` on ${bucketMatch[1]}` : "";
      const key = item.action ? `${item.action}${bucket}` : "MATCH";
      const arr = actionGroups.get(key) ?? [];
      arr.push(item);
      actionGroups.set(key, arr);
    }

    const sortedGroups = [...actionGroups.entries()].sort((a, b) => {
      const aPut = a[0].includes("ACL") ? 10 : 0;
      const bPut = b[0].includes("ACL") ? 10 : 0;
      return (bPut + b[1].length) - (aPut + a[1].length);
    });

    const linesSummary: string[] = [
      `Log summary for ${file} (${list.length} matching lines):`,
    ];
    for (const [actionKey, group] of sortedGroups.slice(0, 12)) {
      const lineNums = group.map((g) => g.lineNumber).sort((a, b) => a - b);
      const minLine = lineNums[0];
      const maxLine = lineNums[lineNums.length - 1];
      const rangeText =
        lineNums.length === 1
          ? `line ${minLine}`
          : lineNums.length <= 4
          ? `lines ${lineNums.join(", ")}`
          : `lines ${minLine}-${maxLine}`;
      const sample1 = group[0]?.text ?? "";
      const sample2 = group.find((g) => g.resource && g.resource !== group[0]?.resource);
      linesSummary.push(
        `- ${actionKey}: ${group.length} record(s) (${rangeText}). Line ${group[0].lineNumber}: ${sample1}`
      );
      if (sample2) {
        linesSummary.push(`  Line ${sample2.lineNumber}: ${sample2.text}`);
      } else if (group.length > 1 && group.length <= 3) {
        for (const g of group.slice(1)) {
          linesSummary.push(`  Line ${g.lineNumber}: ${g.text}`);
        }
      }
    }

    summaries.push(
      createDoc(linesSummary.join("\n"), "log", file, {
        lineNumber: `${list[0].lineNumber}-${list[list.length - 1].lineNumber}`,
        isSummary: true,
      })
    );
  }

  return summaries;
}

function extractMatchingLogs(keywords: string[]): RagDocument[] {
  if (!fs.existsSync(LOGS_DIR)) return [];
  const docs: RagDocument[] = [];
  const entriesForSummary: MatchedLogEntry[] = [];

  const logFiles = fs
    .readdirSync(LOGS_DIR)
    .filter((f) => f.toLowerCase().endsWith(".log"))
    .sort();

  for (const file of logFiles) {
    const fullPath = path.join(LOGS_DIR, file);
    const lines = fs.readFileSync(fullPath, "utf-8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed && textMatches(trimmed, keywords)) {
        const lineNum = idx + 1;
        docs.push(
          createDoc(trimmed, "log", file, {
            lineNumber: lineNum,
          })
        );
        entriesForSummary.push({ file, lineNumber: lineNum, text: trimmed });
      }
    });
  }

  const jsonlPath = path.join(LOGS_DIR, "cloud_acl_audit.json");
  if (fs.existsSync(jsonlPath)) {
    const lines = fs.readFileSync(jsonlPath, "utf-8").split(/\r?\n/);
    lines.forEach((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line) return;
      try {
        const rec = JSON.parse(line) as Record<string, unknown>;
        const text = Object.entries(rec)
          .map(([k, v]) => `${k}=${v}`)
          .join("; ");
        if (textMatches(text, keywords)) {
          const lineNum = idx + 1;
          docs.push(
            createDoc(text, "log", "cloud_acl_audit.json", {
              lineNumber: lineNum,
            })
          );
          entriesForSummary.push({
            file: "cloud_acl_audit.json",
            lineNumber: lineNum,
            text,
            action: typeof rec.action === "string" ? rec.action : undefined,
            resource: typeof rec.resource === "string" ? rec.resource : undefined,
          });
        }
      } catch {
        // skip invalid JSON line
      }
    });
  }

  return [...summarizeLogEntries(entriesForSummary), ...docs];
}

function selectDiverseTopDocs(
  rankedVectorDocs: RagDocument[],
  sqlDocs: RagDocument[],
  maxTotal: number
): RagDocument[] {
  const seen = new Set<string>();
  const selected: RagDocument[] = [];

  const addDoc = (d: RagDocument) => {
    const key = `${d.metadata.citation}::${d.pageContent.slice(0, 80)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    selected.push(d);
    return true;
  };

  for (const d of sqlDocs.slice(0, 6)) {
    addDoc(d);
  }

  const buckets: Array<{ test: (st: string) => boolean; limit: number }> = [
    { test: (st) => st === "pdf" || st === "docx" || st === "text", limit: 4 },
    { test: (st) => st === "email" || st === "email_attachment", limit: 4 },
    { test: (st) => st === "slack", limit: 4 },
    { test: (st) => st === "log" || st === "csv", limit: 4 },
  ];

  for (const bucket of buckets) {
    let count = 0;
    const fileCounts = new Map<string, number>();
    for (const d of rankedVectorDocs) {
      if (count >= bucket.limit) break;
      if (bucket.test(d.metadata.sourceType)) {
        const fc = fileCounts.get(d.metadata.sourceFile) ?? 0;
        if (fc >= 2) continue;
        if (addDoc(d)) {
          count++;
          fileCounts.set(d.metadata.sourceFile, fc + 1);
        }
      }
    }
  }

  for (const d of rankedVectorDocs) {
    if (selected.length >= maxTotal) break;
    addDoc(d);
  }

  return selected.slice(0, maxTotal);
}

export async function retrieve(question: string, topK: number = TOP_K): Promise<RagDocument[]> {
  await ensureDataset();
  const initialKeywords = extractQuestionKeywords(question);

  // Load documents once per request (stateless, discarded after request completes)
  const [allPdfDocs, allDocxDocs] = await Promise.all([
    loadAllPdfPages(),
    loadAllDocx(),
  ]);
  const allTextDocs = loadAllTextDocs();
  const allStaticDocs = [...allPdfDocs, ...allDocxDocs, ...allTextDocs];

  const sqlDocsFirst = sqliteLookup(question, initialKeywords);
  const firstPassDocs: RagDocument[] = [
    ...sqlDocsFirst,
    ...allStaticDocs.filter((d) => textMatches(d.pageContent, initialKeywords)),
    ...extractMatchingEmails(initialKeywords),
    ...extractMatchingSlack(initialKeywords),
    ...extractMatchingCsv(initialKeywords),
    ...extractMatchingLogs(initialKeywords),
  ];

  const sortedFirst = [...firstPassDocs].sort(
    (a, b) =>
      countKeywordMatches(b.pageContent, initialKeywords) -
      countKeywordMatches(a.pageContent, initialKeywords)
  );

  const secondHopTokens = extractSecondHopTokens(sortedFirst, initialKeywords);
  let sqlDocs = sqlDocsFirst;
  let allUnstructured = sortedFirst.filter((d) => d.metadata.sourceType !== "sqlite");

  if (secondHopTokens.length > 0) {
    const secondQuestion = `${question} ${secondHopTokens.join(" ")}`;
    const sqlDocsSecond = sqliteLookup(secondQuestion, secondHopTokens);
    const secondUnstructured = [
      ...allStaticDocs.filter((d) => textMatches(d.pageContent, secondHopTokens)),
      ...extractMatchingEmails(secondHopTokens),
      ...extractMatchingSlack(secondHopTokens),
      ...extractMatchingCsv(secondHopTokens),
      ...extractMatchingLogs(secondHopTokens),
    ];

    const sqlSeen = new Set(sqlDocs.map((d) => d.metadata.citation));
    for (const d of sqlDocsSecond) {
      if (!sqlSeen.has(d.metadata.citation)) {
        sqlSeen.add(d.metadata.citation);
        sqlDocs.push(d);
      }
    }

    const docSeen = new Set(
      allUnstructured.map((d) => `${d.metadata.citation}::${d.pageContent.slice(0, 80)}`)
    );
    for (const d of secondUnstructured) {
      const key = `${d.metadata.citation}::${d.pageContent.slice(0, 80)}`;
      if (!docSeen.has(key)) {
        docSeen.add(key);
        allUnstructured.push(d);
      }
    }
  }

  const allKeywords = [...initialKeywords, ...secondHopTokens];

  let vectorDocs: RagDocument[] = [];
  if (allUnstructured.length > 0) {
    const chunksByBucket: RagDocument[] = [];
    const addBucketChunks = (pred: (st: string) => boolean, docCap: number, chunkCap: number) => {
      const sorted = allUnstructured
        .filter((d) => pred(d.metadata.sourceType))
        .sort((a, b) => {
          const sumBoostA = a.metadata.isSummary ? 25 : 0;
          const sumBoostB = b.metadata.isSummary ? 25 : 0;
          return (
            countKeywordMatches(b.pageContent, allKeywords) +
            sumBoostB -
            (countKeywordMatches(a.pageContent, allKeywords) + sumBoostA)
          );
        });
      const chunks = chunkDocuments(sorted);
      const picked: RagDocument[] = [];
      const perFile = new Map<string, number>();
      for (const ch of chunks) {
        if (picked.length >= chunkCap) break;
        const fKey = ch.metadata.sourceFile;
        const fc = perFile.get(fKey) ?? 0;
        if (fc >= 2) continue;
        perFile.set(fKey, fc + 1);
        picked.push(ch);
      }
      chunksByBucket.push(...picked);
    };

    addBucketChunks((st) => st === "pdf" || st === "docx" || st === "text", 8, 10);
    addBucketChunks((st) => st === "email" || st === "email_attachment", 6, 8);
    addBucketChunks((st) => st === "slack", 8, 8);
    addBucketChunks((st) => st === "log" || st === "csv", 6, 6);

    const searchQuery =
      secondHopTokens.length > 0
        ? `${question} (${secondHopTokens.slice(0, 8).join(", ")})`
        : question;
    vectorDocs = await inMemoryVectorSearch(
      chunksByBucket,
      searchQuery,
      chunksByBucket.length
    );
  }

  return selectDiverseTopDocs(vectorDocs, sqlDocs, topK * 2 + 6);
}
