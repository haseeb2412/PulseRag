# PulseRAG

PulseRAG turns PDF and text files into a searchable knowledge base. Upload a file, watch the API prepare its passages, then ask questions and see which passages support each answer.

## Architecture

```mermaid
flowchart LR
    U[User] --> FE[React frontend]
    FE -->|Upload file| API[Express API]
    API -->|Save document and progress| DB[(Neon PostgreSQL + pgvector)]
    API -->|Extract and split text| API
    API -->|Create passage embeddings| G[Google Gemini]
    API -->|Save passages and vectors| DB
    FE -->|Refresh progress| API
    FE -->|Ask a question| API
    API -->|Embed question and retrieve matches| DB
    API -->|Generate grounded answer| G
    API -->|Stream answer and sources| FE
```

The upload request stays open while the API processes the document. The API saves its current stage and percentage in PostgreSQL, and the frontend refreshes the document list to display that progress. No separate job service is needed.

## Technology choices

| Technology | Role |
| --- | --- |
| React, TypeScript, and Vite | Build the interactive website and its development/production bundles. |
| Node.js and Express | Provide the upload, document-list, health, and question-answering API. |
| Neon PostgreSQL | Store document records, extracted passages, and ingestion progress. |
| pgvector | Store passage embeddings and find passages with similar meaning. |
| Google Gemini | Create embeddings and generate answers from retrieved document passages. |
| `pdf-parse` | Extract text from uploaded PDF files. |
| LangGraph | Organize retrieval, relevance checking, answer generation, and fallback. |
| GitHub Actions | Check the backend and build/deploy the frontend. |

## Project layout

```text
backend/
  src/api/server.ts           Express routes, uploads, and direct ingestion request
  src/db/pool.ts              Neon PostgreSQL connection
  src/rag/graph.ts             Retrieval and answer-generation workflow
  src/services/ingest.ts       PDF/text extraction, chunking, embeddings, and progress
  src/server.ts               Vercel Express entry point
frontend/
  src/App.tsx                 App shell, navigation, and API status
  src/pages/                  Workspace, flow chart, about, and explanation pages
  src/config.ts               Frontend API base URL
.github/workflows/            CI and GitHub Pages deployment workflows
```

## Requirements

- Node.js 22 or later and npm
- A Neon PostgreSQL database with permission to enable the `vector` extension
- A Google Gemini API key

## Local setup

### 1. Install dependencies

```powershell
cd backend
npm ci
cd ..\frontend
npm ci
cd ..
```

### 2. Configure the backend

Create `backend/.env` with your own credentials:

```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
GEMINI_API_KEY=your_gemini_api_key
PORT=4000
```

Keep this file private; do not commit it or share its contents.

### 3. Initialize Neon

Run this in the Neon SQL Editor for the database used by `DATABASE_URL`:

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE documents (
  id BIGSERIAL PRIMARY KEY,
  sha256_hash TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing',
  progress JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE document_chunks (
  id BIGSERIAL PRIMARY KEY,
  document_id BIGINT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  embedding VECTOR(768) NOT NULL,
  UNIQUE (document_id, chunk_index)
);

CREATE INDEX document_chunks_document_id_idx
  ON document_chunks(document_id);

CREATE INDEX document_chunks_embedding_cosine_idx
  ON document_chunks USING hnsw (embedding vector_cosine_ops);
```

If you already have the older PulseRAG tables, add the progress column before deploying this version:

```sql
ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS progress JSONB NOT NULL DEFAULT '{}'::jsonb;
```

Older unfinished records will not resume automatically. Upload those files again after deploying; failed or unfinished records can be retried by uploading the same file.

### 4. Configure and run the frontend

Create `frontend/.env`:

```env
VITE_API_BASE_URL=http://localhost:4000
```

Run the backend in one terminal:

```powershell
cd backend
npm run dev
```

Run the frontend in another terminal:

```powershell
cd frontend
npm run dev
```

Open the Vite URL shown in the frontend terminal, usually `http://localhost:5173`.

## Check the API

```powershell
curl.exe -i http://localhost:4000/
curl.exe -i http://localhost:4000/health
curl.exe -i http://localhost:4000/documents
```

Upload a file (replace the path):

```powershell
curl.exe -i -F "file=@C:\path\to\document.pdf" http://localhost:4000/documents
```

The upload response arrives after processing finishes. It returns the document and number of saved passages, or an error if processing failed.

## API routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | Basic API status. |
| `GET` | `/health` | Checks the PostgreSQL connection. |
| `GET` | `/documents` | Lists documents, passage counts, status, and saved progress. |
| `POST` | `/documents` | Reads, embeds, and stores a PDF/text upload (maximum 10 MB). The request remains open until processing finishes. |
| `POST` | `/query` | Answers a question in a single JSON response. |
| `POST` | `/query/stream` | Streams retrieval progress, the answer, and its sources. |

## Deployment notes

- Deploy the backend API from the `backend/` directory and set `DATABASE_URL` and `GEMINI_API_KEY` in Vercel Production environment variables.
- The API function is configured for a maximum duration of 300 seconds. Large documents or slow model responses can still exceed the host's execution limit.
- The GitHub Pages workflow builds the frontend with `VITE_API_BASE_URL=https://pulserag-backend.vercel.app`.
- Apply the `progress` column migration to the production Neon database before the first deployment of this version.

## More documentation

- [Backend setup and API guide](backend/README.md)
- [Backend file walkthrough and beginner explanation](backend/explanation.md)
