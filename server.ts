import path from "node:path";
import express from "express";
import { requireGeminiKey, ROOT } from "./src/config.ts";
import { runRagGraph } from "./src/graph.ts";
import type { AskResponse, EvidenceItem } from "./src/types.ts";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const FRONTEND_DIR = path.join(ROOT, "frontend");

app.use(express.json());
app.use("/static", express.static(FRONTEND_DIR));

app.get("/", (_req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, "index.html"));
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.post("/ask", async (req, res) => {
  try {
    requireGeminiKey();
    const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
    if (!question) {
      res.status(400).json({ error: "Question is required." });
      return;
    }

    const result = await runRagGraph(question);
    const rawAnswer = result.answer || "";
    const citations = result.citations || [];

    let answerText = "";
    const evidenceItems: EvidenceItem[] = [];

    const evidenceMatch = rawAnswer.match(/(?:^|\n)\s*(?:\*\*)?(?:Supporting\s+)?Evidence:(?:\*\*)?/i);
    if (evidenceMatch && evidenceMatch.index !== undefined) {
      const answerPart = rawAnswer.slice(0, evidenceMatch.index);
      const evidencePart = rawAnswer.slice(evidenceMatch.index + evidenceMatch[0].length);
      answerText = answerPart
        .replace(/^\s*(?:\*\*)?Answer(?:\s*\([^)]+\))?:(?:\*\*)?\s*/i, "")
        .trim();

      for (const rawLine of evidencePart.trim().split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (!trimmed || (!trimmed.startsWith("-") && !trimmed.startsWith("*") && !trimmed.startsWith("•"))) {
          continue;
        }
        const line = trimmed.replace(/^[-*•]\s*/, "").trim();
        const boldColonMatch = line.match(/^\*\*([^*]+?):\*\*\s*(.*)$/);
        if (boldColonMatch) {
          evidenceItems.push({
            source: boldColonMatch[1].trim(),
            detail: boldColonMatch[2].trim(),
          });
        } else {
          const colonIdx = line.indexOf(":");
          if (colonIdx !== -1) {
            const src = line.slice(0, colonIdx).replace(/\*\*/g, "").trim();
            const det = line.slice(colonIdx + 1).replace(/^\*\*\s*/, "").trim();
            evidenceItems.push({ source: src, detail: det });
          } else {
            evidenceItems.push({ source: line.replace(/\*\*/g, "").trim(), detail: "" });
          }
        }
      }
    } else {
      answerText = rawAnswer
        .replace(/^\s*(?:\*\*)?Answer(?:\s*\([^)]+\))?:(?:\*\*)?\s*/i, "")
        .trim();
    }

    if (evidenceItems.length === 0 && citations.length > 0 && !answerText.includes("Insufficient evidence")) {
      for (const c of citations) {
        evidenceItems.push({ source: c, detail: "" });
      }
    }

    const payload: AskResponse = {
      question,
      answer: answerText || "Insufficient evidence found in the dataset.",
      evidence: evidenceItems,
    };

    res.json(payload);
  } catch (err) {
    let message = err instanceof Error ? err.message : "Failed to process question.";
    try {
      const parsed = JSON.parse(message);
      if (parsed?.error?.message) {
        message = parsed.error.message;
      }
    } catch {
      // message is already plain text
    }
    console.error("[/ask error]", err);
    res.status(500).json({ error: message });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`MWI RAG Quest server listening on http://0.0.0.0:${PORT}`);
});
