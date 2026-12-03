"""On-demand retriever: only extract, chunk, and embed sources relevant to the question.

No upfront /ingest of the whole dataset. When a question arrives:
1. Direct SQLite lookup for structured questions
2. Keyword matching over raw file contents to find relevant unstructured sources
3. Chunk only those relevant sources
4. Embed just those chunks (small batch, within rate limits)
5. In-memory ChromaDB similarity search
6. Return combined results with citations
"""
from __future__ import annotations

import csv
import json
import re
from pathlib import Path
from typing import List

from langchain_community.document_loaders import PyPDFLoader
from langchain_core.documents import Document
from langchain_chroma import Chroma
from docx import Document as DocxDocument

from app.config import (
    TOP_K, DOCUMENTS_DIR, EMAILS_DIR, SLACK_DIR, LOGS_DIR,
)
from app import chunker, vectorstore
from app.extractors.base import doc
from app.sqlstore import query, rows_to_documents, TABLE_PK, find_ids, TABLE_KEYWORDS


# Stop words for keyword extraction
STOP_WORDS = {
    'the','and','or','for','with','from','that','this','these','those',
    'have','has','had','been','were','was','are','is','am','be','do',
    'does','did','will','would','could','should','may','might','must',
    'shall','can','need','want','like','just','only','also','even',
    'still','then','than','such','both','each','few','more','most',
    'other','some','any','all','no','not','nor','own','same','so',
    'too','very','your','you','we','they','them','their','our','us',
    'my','me','i','a','an','in','on','at','by','to','of','as','if',
    'but','what','who','when','where','which','whose','whom','how',
    'why','tell','give','show','list','find','search','look','get',
}

ID_TOKEN_RE = re.compile(r"\b(?:CR|EMP|PAY|TXN|AG|INC|STR|OVR|PERM|VWR|PRJ|HDFC|AAG)-\w+\b", re.IGNORECASE)
AMOUNT_RE = re.compile(r"\b\d[\d,]*(?:\.\d+)?\b")


def _question_keywords(question: str) -> List[str]:
    """Extract meaningful keywords from a question for source filtering."""
    keywords: List[str] = []
    # Entity IDs (CR-208, EMP-001, etc.)
    keywords += ID_TOKEN_RE.findall(question)
    # Amounts
    keywords += AMOUNT_RE.findall(question)
    # Meaningful words (length > 3, not stop words)
    words = re.findall(r"\b[a-zA-Z]{4,}\b", question.lower())
    keywords += [w for w in words if w not in STOP_WORDS][:12]
    # Deduplicate preserving order
    seen = set()
    result: List[str] = []
    for kw in keywords:
        kl = kw.lower()
        if kl not in seen and len(kl) > 2:
            seen.add(kl)
            result.append(kw)
    return result


def _text_matches(text: str, keywords: List[str]) -> bool:
    """Check if text contains any of the keywords (case-insensitive)."""
    tl = text.lower()
    return any(kw.lower() in tl for kw in keywords)


# ---------------------------------------------------------------------------
# SQLite structured lookup
# ---------------------------------------------------------------------------
def _sqlite_lookup(question: str) -> List[Document]:
    """Direct SQLite query for structured questions."""
    table = None
    q = question.lower()
    for t, kws in TABLE_KEYWORDS.items():
        if any(k in q for k in kws):
            table = t
            break
    if not table:
        return []
    docs: List[Document] = []
    ids = find_ids(question)
    if ids:
        pk_col = TABLE_PK[table]
        for token in ids[:5]:
            try:
                rows = query(f"SELECT * FROM [{table}] WHERE [{pk_col}] = ?", (token,))
                docs += rows_to_documents(rows, table)
            except Exception:
                pass
    else:
        try:
            rows = query(f"SELECT * FROM [{table}] LIMIT 5")
            docs = rows_to_documents(rows, table)
        except Exception:
            docs = []
    return docs


# ---------------------------------------------------------------------------
# Unstructured source extractors (keyword-filtered)
# ---------------------------------------------------------------------------
def _extract_matching_pdfs(keywords: List[str]) -> List[Document]:
    docs: List[Document] = []
    for pdf_path in sorted(Path(DOCUMENTS_DIR).glob("*.pdf")):
        loader = PyPDFLoader(str(pdf_path))
        pages = loader.load()
        for page in pages:
            if _text_matches(page.page_content, keywords):
                meta = page.metadata or {}
                page_num = int(meta.get("page", 0)) + 1
                docs.append(doc(
                    text=page.page_content,
                    source_type="pdf",
                    source_file=pdf_path.name,
                    page=page_num,
                    source_path=str(pdf_path),
                ))
    return docs


def _extract_matching_docx(keywords: List[str]) -> List[Document]:
    docs: List[Document] = []
    for path in sorted(Path(DOCUMENTS_DIR).glob("*.docx")):
        d = DocxDocument(str(path))
        parts = [p.text for p in d.paragraphs if p.text.strip()]
        for table in d.tables:
            for row in table.rows:
                parts.append(" | ".join(cell.text for cell in row.cells))
        text = "\n".join(parts)
        if text.strip() and _text_matches(text, keywords):
            docs.append(doc(
                text=text,
                source_type="docx",
                source_file=path.name,
            ))
    return docs


def _extract_matching_csv(keywords: List[str]) -> List[Document]:
    docs: List[Document] = []
    for csv_path in sorted(Path(LOGS_DIR).glob("*.csv")):
        with open(csv_path, newline="", encoding="utf-8", errors="replace") as f:
            reader = csv.DictReader(f)
            for i, row in enumerate(reader, start=2):
                text = "; ".join(f"{k}={v}" for k, v in row.items() if v is not None)
                if _text_matches(text, keywords):
                    docs.append(doc(
                        text=text,
                        source_type="csv",
                        source_file=csv_path.name,
                        line_number=i,
                        row_index=i - 1,
                    ))
    return docs


def _extract_matching_emails(keywords: List[str]) -> List[Document]:
    docs: List[Document] = []
    emails_path = EMAILS_DIR / "emails.json"
    with open(emails_path, encoding="utf-8", errors="replace") as f:
        emails = json.load(f)
    for email in emails:
        text = (
            f"Subject: {email.get('subject', '')}\n"
            f"From: {email.get('sender', '')}\n"
            f"To: {', '.join(email.get('recipients', []))}\n"
            f"CC: {', '.join(email.get('cc', []))}\n"
            f"Date: {email.get('timestamp_utc', '')}\n\n"
            f"{email.get('body', '')}"
        )
        if _text_matches(text, keywords):
            eid = email.get("email_id", "?")
            docs.append(doc(
                text=text,
                source_type="email",
                source_file="emails.json",
                email_id=eid,
                thread_id=email.get("thread_id"),
                sender=email.get("sender"),
                recipients=email.get("recipients"),
                timestamp_utc=email.get("timestamp_utc"),
            ))
    # Email attachments
    att_dir = EMAILS_DIR / "attachments"
    if att_dir.exists():
        for att in sorted(att_dir.iterdir()):
            if att.is_file():
                text = att.read_text(encoding="utf-8", errors="replace")
                if _text_matches(text, keywords):
                    docs.append(doc(
                        text=text,
                        source_type="email_attachment",
                        source_file=att.name,
                        email_id="ATTACHMENT",
                    ))
    return docs


def _extract_matching_slack(keywords: List[str]) -> List[Document]:
    docs: List[Document] = []
    # Users
    users_path = SLACK_DIR / "users.json"
    with open(users_path, encoding="utf-8", errors="replace") as f:
        users = json.load(f)
    for u in users:
        text = (
            f"Slack user {u.get('display_name')} ({u.get('name')}) - "
            f"{u.get('role')} in {u.get('department')} - {u.get('email')}"
        )
        if _text_matches(text, keywords):
            docs.append(doc(
                text=text,
                source_type="slack",
                source_file="users.json",
                message_id=u.get("user_id"),
                user_id=u.get("user_id"),
                emp_id=u.get("emp_id"),
                role=u.get("role"),
                department=u.get("department"),
                is_admin=u.get("is_admin"),
            ))
    # Channels
    channels_path = SLACK_DIR / "channels.json"
    with open(channels_path, encoding="utf-8", errors="replace") as f:
        channels = json.load(f)
    for c in channels:
        text = (
            f"Channel #{c.get('name')}: {c.get('topic')}. "
            f"Purpose: {c.get('purpose')}. Members: {len(c.get('member_user_ids', []))}"
        )
        if _text_matches(text, keywords):
            docs.append(doc(
                text=text,
                source_type="slack",
                source_file="channels.json",
                message_id=c.get("channel_id"),
                channel_id=c.get("channel_id"),
                channel_name=c.get("name"),
                is_private=c.get("is_private"),
            ))
    # Messages
    messages_path = SLACK_DIR / "messages.json"
    with open(messages_path, encoding="utf-8", errors="replace") as f:
        messages = json.load(f)
    for m in messages:
        text = (
            f"[{m.get('timestamp_utc')}] {m.get('user_id')} ({m.get('emp_id')}) "
            f"in {m.get('channel_name')}: {m.get('text', '')}"
        )
        if _text_matches(text, keywords):
            docs.append(doc(
                text=text,
                source_type="slack",
                source_file="messages.json",
                message_id=m.get("message_id"),
                channel_id=m.get("channel_id"),
                channel_name=m.get("channel_name"),
                user_id=m.get("user_id"),
                emp_id=m.get("emp_id"),
                timestamp_utc=m.get("timestamp_utc"),
            ))
    return docs


def _extract_matching_logs(keywords: List[str]) -> List[Document]:
    docs: List[Document] = []
    for log_path in sorted(Path(LOGS_DIR).glob("*.log")):
        with open(log_path, encoding="utf-8", errors="replace") as f:
            for i, line in enumerate(f, start=1):
                line = line.rstrip("\n")
                if line.strip() and _text_matches(line, keywords):
                    docs.append(doc(
                        text=line,
                        source_type="log",
                        source_file=log_path.name,
                        line_number=i,
                    ))
    jsonl_path = LOGS_DIR / "cloud_acl_audit.json"
    if jsonl_path.exists():
        with open(jsonl_path, encoding="utf-8", errors="replace") as f:
            for i, line in enumerate(f, start=1):
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                text = "; ".join(f"{k}={v}" for k, v in rec.items())
                if _text_matches(text, keywords):
                    docs.append(doc(
                        text=text,
                        source_type="log",
                        source_file=jsonl_path.name,
                        line_number=i,
                    ))
    return docs


# ---------------------------------------------------------------------------
# In-memory vector search
# ---------------------------------------------------------------------------
def _in_memory_vector_search(chunks: List[Document], question: str, k: int) -> List[Document]:
    """Embed chunks in a temporary in-memory ChromaDB and search the question."""
    if not chunks:
        return []
    embeddings = vectorstore.get_embeddings()
    vs = Chroma(
        embedding_function=embeddings,
        # no persist_directory = in-memory only, discarded after query
    )
    vs.add_documents(chunks)
    return vs.similarity_search(question, k=k)


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------
def retrieve(question: str, top_k: int = TOP_K) -> List[Document]:
    """On-demand retrieval for a single question.

    No pre-built index. Extracts, chunks, and embeds only sources that
    match the question's keywords, plus direct SQLite lookup for structured
    queries. Every question is handled independently.
    """
    keywords = _question_keywords(question)

    # 1) Direct SQLite lookup for structured questions
    sql_docs = _sqlite_lookup(question)

    # 2) Extract only unstructured sources matching keywords
    unstructured_docs: List[Document] = []
    unstructured_docs += _extract_matching_pdfs(keywords)
    unstructured_docs += _extract_matching_docx(keywords)
    unstructured_docs += _extract_matching_csv(keywords)
    unstructured_docs += _extract_matching_emails(keywords)
    unstructured_docs += _extract_matching_slack(keywords)
    unstructured_docs += _extract_matching_logs(keywords)

    # 3) Vector search over only the matching unstructured chunks
    vector_docs: List[Document] = []
    if unstructured_docs:
        chunks = chunker.chunk_documents(unstructured_docs)
        vector_docs = _in_memory_vector_search(chunks, question, top_k)

    # 4) Combine SQL + vector results, deduplicate by citation
    seen = set()
    combined: List[Document] = []
    for d in sql_docs + vector_docs:
        cite = d.metadata.get("citation", d.metadata.get("source_file", "unknown"))
        if cite in seen:
            continue
        seen.add(cite)
        combined.append(d)

    return combined[: top_k * 2]
