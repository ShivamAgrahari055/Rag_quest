# MWI RAG Quest — Stateless RAG Q&A over the Media Wave Interactive Dataset

A stateless Retrieval-Augmented Generation (RAG) question-answering application for the [RAG Quest 2026 dataset](https://github.com/Application-Club-MNNIT/mwi_dataset) built with **Node.js**, **TypeScript**, **Express**, the **Google GenAI SDK (`@google/genai`)**, built-in **`node:sqlite`**, per-query in-memory vector search, and a clean **HTML/CSS/JS** frontend.

Every question is handled as a fully independent request — there is **no chat memory, no conversation history, and no persistent vector index**. Sources are extracted, chunked, and embedded on demand per query, keeping API usage low and avoiding unnecessary rate limits.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Runtime** | Node.js 22 (ESM + native TypeScript support) |
| **Language** | TypeScript (`typescript`, `tsx` for dev) |
| **Web Server / API** | Express 5 (`server.ts`) |
| **AI SDK** | `@google/genai` (server-side only) |
| **Embedding Model** | `gemini-embedding-2` |
| **Generation Model** | `gemini-3.1-flash-lite` |
| **Vector Search** | Ephemeral per-query in-memory cosine similarity (`src/vectorstore.ts`) |
| **Structured Database** | Built-in `node:sqlite` (`DatabaseSync`, read-only over `mwi_enterprise.db`) |
| **Document Parsers** | `pdfjs-dist` (PDF pages), `mammoth` (DOCX), `csv-parse` (CSV logs), native `fs` / `JSON` (Markdown, `.txt`, `.log`, JSON/JSONL, emails, Slack) |
| **Configuration** | `dotenv` (`.env` / `GEMINI_API_KEY`) |
| **Frontend** | Vanilla HTML5, CSS3, and JavaScript (`frontend/`) |

---

## Key Principles & Constraints Honoured

* **Zero local ML models:** No Transformers, PyTorch, TensorFlow, or Hugging Face models — all embeddings and text generation go through the Gemini API.
* **Server-side API key:** `GEMINI_API_KEY` is accessed strictly on the server via `@google/genai` and never exposed to the browser.
* **Stateless per request:** No conversation memory, no session checkpointer, and no pre-built persistent vector database.
* **Automatic dataset bootstrap:** If `data/mwi_dataset` is missing on disk, `src/dataset.ts` automatically clones it on demand.

---

## Project Layout

```text
.
├── README.md
├── .env.example                  # Environment template (GEMINI_API_KEY=)
├── package.json                  # Scripts (dev, build, start, lint) & dependencies
├── tsconfig.json                 # TypeScript configuration (NodeNext / ES2022)
├── metadata.json                 # App metadata & server-side Gemini capability
├── server.ts                     # Express server (GET /, GET /health, POST /ask, /static)
├── src/
│   ├── config.ts                 # Dataset paths, Gemini model constants, chunk params, citation builders
│   ├── types.ts                  # Shared TypeScript interfaces (RagDocument, AskResponse, EvidenceItem)
│   ├── dataset.ts                # Automatic fallback clone of mwi_dataset if missing
│   ├── sqlstore.ts               # Direct read-only node:sqlite lookups across 11 enterprise tables
│   ├── chunker.ts                # Recursive text splitter preserving source metadata
│   ├── gemini.ts                 # @google/genai client, batched embeddings, and retry-enabled generation
│   ├── vectorstore.ts            # Ephemeral per-query cosine similarity search
│   ├── retriever.ts              # Two-hop keyword, SQLite, log-summary, and balanced vector retriever
│   └── graph.ts                  # Stateless 3-step pipeline: Retrieve -> Process -> Answer
├── frontend/
│   ├── index.html                # Single-question QA interface
│   ├── style.css                 # Clean card layout, structured bullet & inline-code styling
│   └── script.js                 # Calls POST /ask and safely renders formatted answers & evidence
└── data/
    └── mwi_dataset/              # Cloned Media Wave Interactive dataset (gitignored)
```

---

## How It Works

Each `POST /ask` request runs a stateless 3-stage pipeline (`src/graph.ts`):

1. **Retrieve (`src/retriever.ts`):**
   * **Keyword & ID Extraction:** Extracts entity IDs (`CR-208`, `EMP-001`, `INC-2026-008`, `PAY-8801`, etc.), numeric amounts, and meaningful terms (including short acronyms like `pii`, `kyc`, `acl`, `s3`, `cdn`).
   * **Direct SQLite Lookup (`src/sqlstore.ts`):** Queries matching tables in `mwi_enterprise.db` (`employees`, `creators`, `payouts`, `transactions`, `incidents`, `dmca_strikes`, `agencies`, `fraud_overrides`, `projects`, `channel_status`, `role_permissions`) using `node:sqlite`.
   * **Second-Hop Entity Discovery:** Scans top first-pass matches for newly uncovered identifiers (such as S3 bucket URIs, filenames, incident IDs, and external IPs) and performs a targeted second pass across all sources.
   * **Log Aggregation:** Summarizes multi-line log matches (e.g., `cloud_acl_audit.json`) by action and bucket with exact line numbers/ranges and counts so audit patterns aren't lost to truncation.
   * **Per-Bucket Chunking & Vector Search:** Chunks top documents with balanced per-source caps (staying around ~30 chunks per query to fit comfortably within Gemini's free-tier embedding rate limits), embeds them on the fly with `gemini-embedding-2`, ranks via cosine similarity, and selects a source-diverse context set.

2. **Process (`src/graph.ts`):**
   * Organizes the retrieved SQLite rows, PDF pages, DOCX files, Markdown/text docs, emails, Slack messages, CSVs, and log summaries with exact source metadata (`[DOC: file#p2]`, `[SQL: table:pk]`, `[LOG: file:line]`, `[EMAIL: id]`, `[SLACK: id]`).

3. **Answer (`src/graph.ts` + `server.ts`):**
   * Calls `gemini-3.1-flash-lite` to produce a structured bulleted answer and category-grouped supporting evidence, then returns `{ question, answer, evidence }` to the frontend.

---

## Answer & Evidence Format

Answers are returned and rendered as structured bullet points with bold labels, nested sub-bullets, and inline monospace identifiers, followed by category-grouped **Evidence**:

* **Answer:** Concise factual bullets (e.g., exposed bucket, files inside with byte sizes, violated security standard/section, or creator/payout/approver details).
* **Evidence:** Grouped by source category (e.g., **Policy Document**, **SQLite Database**, **Cloud Audit Log**, **Emails**, **Slack Logs** / **Slack & Emails**) citing exact filenames, page numbers (`#p2`), table primary keys, log line numbers/ranges, and message IDs.

If no supporting evidence exists in the dataset, the response is:

```text
Insufficient evidence found in the dataset.
```

---

## Setup & Running Locally

### 1. Prerequisites

* **Node.js 22+** and **npm**
* A **Gemini API key** (`GEMINI_API_KEY`)

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment

Copy `.env.example` to `.env` and add your Gemini API key:

```bash
cp .env.example .env
```

```env
GEMINI_API_KEY=your_gemini_api_key_here
```

### 4. Run the App

* **Development mode:**
  ```bash
  npm run dev
  ```
* **Type-check / build:**
  ```bash
  npm run build
  ```
* **Production mode:**
  ```bash
  npm start
  ```

The server listens on `http://0.0.0.0:3000`.

---

## API Endpoints

* `GET /` — Serves the web Q&A interface (`frontend/index.html`)
* `GET /health` — Health check (`{"status":"ok"}`)
* `POST /ask` — Accepts `{ "question": "..." }` and returns `{ "question", "answer", "evidence" }`

### Example API Request

```bash
curl -X POST http://127.0.0.1:3000/ask \
  -H "Content-Type: application/json" \
  -d '{"question":"Which cloud storage bucket caused the PII exposure, what files were inside, and which security standard did it violate?"}'
```

### Example Questions

* *"What is the monetization policy for Partner creators?"*
* *"Who is the VP of Partnerships?"*
* *"What are the details of employee EMP-001?"*
* *"What were the total net payouts to creator CR-208?"*
* *"What happened in the Mumbai CDN incident INC-2026-008?"*
* *"Which creators have active DMCA strikes?"*
* *"Which cloud storage bucket caused the PII exposure, what files were inside, and which security standard did it violate?"*

---

## Notes

* **Rate Limits:** Embeddings use `gemini-embedding-2` (100 requests/minute on the Gemini free tier). Each question caps embedded chunks per source category (~30 chunks total) to minimize quota usage.
* **Dataset:** `data/mwi_dataset/` is cloned from `https://github.com/Application-Club-MNNIT/mwi_dataset` and is ignored by Git.
