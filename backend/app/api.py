"""FastAPI backend for the MWI RAG Quest stateless Q&A app.

Endpoints:
  GET  /            - serves the HTML/CSS frontend
  POST  /ask        - ask a question; returns answer + evidence
  POST  /ingest     - (re)build the ChromaDB index from the dataset
  GET   /health     - health check

Stateless: every /ask is an independent request. No conversation history.
"""
from __future__ import annotations

from fastapi import FastAPI
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from typing import Optional, List

from app.graph import graph
from app.config import require_gemini_key, ROOT
from app import extractors, merger, chunker, vectorstore


app = FastAPI(title="MWI RAG Quest - Stateless RAG Q&A over Media Wave Interactive dataset")


class AskRequest(BaseModel):
    question: str


class EvidenceItem(BaseModel):
    source: str
    detail: str


class AskResponse(BaseModel):
    question: str
    answer: str
    evidence: List[EvidenceItem]


class IngestResponse(BaseModel):
    status: str
    documents_indexed: int


@app.get("/", response_class=HTMLResponse)
def index():
    with open(ROOT / "frontend" / "index.html", "r", encoding="utf-8") as f:
        return f.read()


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/ask", response_model=AskResponse)
def ask(req: AskRequest):
    require_gemini_key()
    result = graph.invoke({"question": req.question})
    raw_answer = result.get("answer", "")
    citations = result.get("citations", [])

    # Parse the LLM output into Answer + Evidence sections.
    answer_text = ""
    evidence_items: List[EvidenceItem] = []
    if "Evidence:" in raw_answer:
        answer_part, evidence_part = raw_answer.split("Evidence:", 1)
        answer_text = answer_part.replace("Answer:", "").strip()
        for line in evidence_part.strip().splitlines():
            line = line.strip()
            if not line or line.startswith("-") is False:
                continue
            line = line.lstrip("- ").strip()
            if ": " in line:
                src, det = line.split(": ", 1)
            elif ":" in line:
                src, det = line.split(":", 1)
            else:
                src, det = line, ""
            evidence_items.append(EvidenceItem(source=src.strip(), detail=det.strip()))
    else:
        answer_text = raw_answer.replace("Answer:", "").strip()

    # Fallback evidence from citations if LLM didn't produce structured evidence.
    if not evidence_items and citations:
        for c in citations:
            evidence_items.append(EvidenceItem(source=c, detail=""))

    return AskResponse(
        question=req.question,
        answer=answer_text or "Insufficient evidence found in the dataset.",
        evidence=evidence_items,
    )


@app.post("/ingest", response_model=IngestResponse)
def ingest():
    require_gemini_key()
    docs = extractors.load_all()
    merged = merger.merge_documents([docs])
    chunks = chunker.chunk_documents(merged)
    vectorstore.build_vectorstore(chunks, reset=True)
    return IngestResponse(status="indexed", documents_indexed=len(chunks))


# Serve frontend static assets (css/js)
app.mount("/static", StaticFiles(directory=str(ROOT / "frontend")), name="static")
