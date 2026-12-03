# MWI RAG Quest — Stateless RAG Q&A over the Media Wave Interactive dataset

A stateless Retrieval-Augmented Generation (RAG) question-answering application
for the [RAG Quest 2026 dataset](https://github.com/Application-Club-MNNIT/mwi_dataset)
built with **LangChain**, **LangGraph**, **Gemini API**, **ChromaDB**, **SQLite**,
**FastAPI** and a small HTML/CSS frontend.

Every question is handled as a fully independent request — there is **no chat
memory, no conversation history, no checkpointer, and no persistent chat state**.

## Tech stack

| Layer | Tool |
|-------|------|
| Language | Python 3.12 |
| Web framework | FastAPI + uvicorn |
| Orchestration | LangChain + LangGraph (stateless) |
| Embeddings / LLM | Gemini API (`gemini-embedding-2`, `gemini-3.5-flash-lite`) |
| Vector store | ChromaDB (LangChain integration, persisted to disk) |
| Structured queries | SQLite (direct `sqlite3`, no ORM) |
| Frontend | HTML/CSS/JS |

## Restrictions honoured

* No Transformers, PyTorch, or TensorFlow.
* No Hugging Face models.
* No local embedding or LLM models — all AI calls go through the Gemini API.
* No chat memory / conversation history / checkpointer.
* No agents — a single stateless 3-node LangGraph workflow (Retrieve → Process → Answer).
* APIs only for AI model operations.

## Project layout

```
Rag Quest/
├── .env.example                  # copy to .env and add GEMINI_API_KEY
├── README.md
├── backend/
│   ├── requirements.txt          # pip install -r backend/requirements.txt
│   ├── app/
│   │   ├── __init__.py
│   │   ├── config.py             # paths, Gemini models, chunk sizes, citation formats
│   │   ├── extractors/           # one loader per source type
│   │   │   ├── __init__.py       # load_all() — merges every source
│   │   │   ├── base.py           # Document builder + citation strings
│   │   │   ├── pdf_loader.py     # LangChain PyPDFLoader
│   │   │   ├── docx_loader.py    # python-docx
│   │   │   ├── csv_loader.py     # gifting + payment-gateway CSVs
│   │   │   ├── email_loader.py   # emails.json + attachments
│   │   │   ├── slack_loader.py   # channels, users, messages
│   │   │   ├── log_loader.py     # .log files + JSONL audit log
│   │   │   └── sqlite_loader.py  # mwi_enterprise.db rows as Documents
│   │   ├── merger.py             # merge extracted Documents (dedupe)
│   │   ├── chunker.py            # RecursiveCharacterTextSplitter
│   │   ├── vectorstore.py        # Gemini embeddings + ChromaDB
│   │   ├── sqlstore.py           # direct SQLite queries -> Documents
│   │   ├── retriever.py          # hybrid retriever (vector + keyword + SQLite)
│   │   ├── graph.py              # stateless LangGraph 3-node workflow
│   │   └── api.py                # FastAPI app
│   └── chroma_db/                # created on ingest (vector index)
├── data/
│   └── mwi_dataset/              # cloned dataset
└── frontend/
    ├── index.html                # simple QA interface (not a chatbot)
    ├── style.css
    └── script.js
```

## How it works (beginner-friendly)

1. **Extraction** — `extractors/` reads every file type in the dataset
   (PDFs, DOCX, CSV, JSON, emails, Slack, logs, SQLite) and turns each piece
   into a LangChain `Document` that keeps its source metadata (filename, page,
   row ID, line number, email ID, message ID).
2. **Merge + chunk** — all Documents are merged into one list and split into
   overlapping chunks so they fit into the embedding model.
3. **Embed + store** — chunks are embedded with Gemini's `gemini-embedding-2`
   API and stored in ChromaDB.
4. **Retrieve** — for each question, the app does:
   * vector similarity search in ChromaDB,
   * keyword search for exact IDs/names/amounts (e.g. `CR-208`, `$500`),
   * direct SQLite lookup when the question mentions a database entity.
5. **LangGraph (stateless)** — three nodes run in order, with no memory:
   * **retrieve** — fetch relevant info
   * **process** — combine evidence with citations
   * **answer** — call Gemini `gemini-1.5-flash` to answer with citations
6. **FastAPI** — `/ask` takes a question and returns the answer plus evidence;
   `/ingest` (re)builds the index. Every request is independent.

Citations follow the dataset README:
* `[DOC: file#p2]` — document page
* `[SQL: table:pk]` — database row
* `[LOG: file:line]` — log line
* `[EMAIL: id]` — email
* `[SLACK: id]` — Slack message

## Answer format

Every answer is returned as:

```
Question: <user's question>

Answer: <clear response with citations>

Evidence:
- <source filename / record ID / page>: <supporting information>
```

If the answer cannot be established from the dataset:

```
Insufficient evidence found in the dataset.
```

## Setup

### 1. Get a Gemini API key

Create an API key at https://makersuite.google.com/app/apikey

### 2. Install dependencies

From the `Rag Quest` folder:

```powershell
cd backend
pip install -r requirements.txt
```

### 3. Configure the API key

```powershell
copy .env.example .env
```

Then edit `.env` and paste your key:

```
GEMINI_API_KEY=...
```

### 4. Run the app

```powershell
cd backend
set GEMINI_API_KEY=...
uvicorn app.api:app --reload
```

Open http://127.0.0.1:8000 in your browser.

## Usage

1. Click **Build / Rebuild Index** to extract, embed, and index the whole
   dataset into ChromaDB (this calls the Gemini embeddings API once).
2. Type a question and click **Submit**. Example questions:
   * "What is the monetization policy for Partner creators?"
   * "Who is the VP of Partnerships?"
   * "What were the total net payouts to creator CR-208?"
   * "What happened in the Mumbai CDN incident INC-2026-008?"
   * "Which creators have active DMCA strikes?"
   * "Which cloud storage bucket caused the PII exposure?"
3. The answer includes evidence you can verify against the dataset.
4. Each question is independent — submitting a new question clears the previous
   result and performs a fresh retrieval.

## Running without the frontend (API only)

```powershell
curl -X POST http://127.0.0.1:8000/ask ^
  -H "Content-Type: application/json" ^
  -d "{\"question\":\"What is the monetization policy for Partner creators?\"}"
```

## Notes

* The first `/ingest` call embeds every document with the Gemini embedding API.
  Keep an eye on your Gemini usage/costs.
* Set `GEMINI_API_KEY` as an environment variable or in `.env` (created from
  `.env.example`). The app will not answer questions without a key.
* `data/mwi_dataset/` is a git clone of the public dataset; it is data, not
  source code you wrote.
