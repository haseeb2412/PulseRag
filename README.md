# PulseRAG

PulseRAG is a document question-answering app. Upload a PDF or text file, follow its processing steps, then ask questions and see the passages used to form each answer.

## How the project works

### Document ingestion

```mermaid
flowchart LR
    U[User] --> FE[React workspace]
    FE -->|Upload file| API[Express API]
    API -->|SHA-256 deduplication and document record| PG[(Neon PostgreSQL + pgvector)]
    API -->|Create ingestion job| R[(Redis + BullMQ)]
    R --> W[Ingestion worker]
    W -->|Extract text and split into overlapping chunks| W
    W -->|Create 768-dimensional embeddings| G[Google Gemini API]
    W -->|Store chunks and vectors| PG
    FE -->|Poll status, queue position, and progress| API
```

### Question answering

```mermaid
flowchart LR
    U[User question] --> FE[React workspace]
    FE -->|POST /query/stream| API[Express API]
    API -->|Embed question| G[Google Gemini API]
    API -->|Cosine similarity search| PG[(Neon PostgreSQL + pgvector)]
    PG -->|Relevant document passages| API
    API -->|Question plus retrieved context| G
    G -->|Grounded answer| API
    API -->|Stream progress, answer, and sources| FE
```

The ingestion worker runs as a separate process so uploads can be queued and processed in the background. The frontend shows each ingestion stage and streams query progress to the user.

## Technologies and why they are used

| Technology | Why it is used |
| --- | --- |
| React + TypeScript | Builds a typed, interactive interface for upload, progress, and question answering. |
| Vite | Runs the frontend development server and creates its production build. |
| Node.js + Express | Provides the HTTP API for uploads, document status, and questions. |
| BullMQ + Redis | Queues ingestion jobs and tracks their progress outside the API request. |
| Neon PostgreSQL | Stores document records and extracted text passages in a hosted PostgreSQL database. |
| pgvector | Stores embeddings and finds passages by vector similarity. |
| Google Gemini | Creates text embeddings and generates answers from retrieved passages. |
| pdf-parse | Extracts text from uploaded PDF files. |
| LangGraph | Organizes question answering into retrieval, relevance, and response stages. |
| GitHub Actions | Type-checks the backend, lints and builds the frontend, and publishes the frontend build artifact on `main`. |

## Project layout

```text
backend/
  src/api/server.ts           Express API and HTTP routes
  src/db/pool.ts              PostgreSQL connection and pgvector setup
  src/rag/graph.ts             Retrieval and answer-generation workflow
  src/workers/queue.ts         Redis connection and BullMQ queue
  src/workers/ingest.worker.ts PDF/text processing, chunking, and embeddings
frontend/
  src/App.tsx                 App shell and navigation
  src/pages/                  Workspace, flow chart, about, and explanation pages
  src/config.ts               Frontend API base URL
.github/workflows/ci-cd.yml   GitHub Actions checks and build artifact
```

## Requirements

- Node.js 22 or later and npm
- A Neon PostgreSQL database with permission to enable the `vector` extension
- Redis (Docker is one way to run it locally)
- A Google Gemini API key

## Setup

### 1. Install dependencies

From the repository root, install each app's dependencies:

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
REDIS_URL=redis://127.0.0.1:6379
PORT=4000
```

Use the connection string for your Neon database. Do not commit `.env` files or expose their values publicly.

### 3. Initialize the Neon database

Run this SQL in the Neon SQL Editor for the database referenced by `DATABASE_URL`:

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE documents (
  id BIGSERIAL PRIMARY KEY,
  sha256_hash TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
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

The embedding dimension in the database must match the dimension configured in the backend. The HNSW index is optional for a small local development database.

### 4. Start Redis

If Docker Desktop is installed, run:

```powershell
docker run -d --name pulserag-redis -p 6379:6379 redis:7
```

If the container already exists, start it with `docker start pulserag-redis`. If Redis is hosted elsewhere, set `REDIS_URL` to that connection URL.

### 5. Configure the frontend

Create `frontend/.env`:

```env
VITE_API_BASE_URL=http://localhost:4000
```

Restart the frontend development server after changing this value.

## Run locally

Run each process in its own terminal, from the repository root.

**Terminal 1 — API:**

```powershell
cd backend
npm run dev
```

**Terminal 2 — ingestion worker:**

```powershell
cd backend
npm run dev:worker
```

**Terminal 3 — frontend:**

```powershell
cd frontend
npm run dev
```

Open the Vite URL shown in the frontend terminal (usually `http://localhost:5173`). The API runs at `http://localhost:4000` by default.

## Check the API

Open `http://localhost:4000/` or run in PowerShell:

```powershell
curl.exe http://localhost:4000/
curl.exe http://localhost:4000/health
```

The root route returns `{"status":"ok","service":"pulserag-api"}`. The health route also checks the PostgreSQL connection.

## API routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | Basic API status. |
| `GET` | `/health` | Checks the PostgreSQL connection. |
| `GET` | `/documents` | Lists documents, chunk counts, queue positions, and ingestion progress. |
| `POST` | `/documents` | Accepts a PDF or text upload and queues ingestion (maximum 10 MB). |
| `POST` | `/query` | Answers a question in a single JSON response. |
| `POST` | `/query/stream` | Streams query progress, the answer, and its sources. |

## CI/CD workflow

`.github/workflows/ci-cd.yml` runs on pushes and pull requests targeting `main`, `develop`, or `haseeb`, and can also be started manually from GitHub Actions. It installs dependencies, type-checks the backend, lints and builds the frontend, and uploads the frontend build as an artifact on pushes to `main`. A hosting provider is not configured, so the workflow does not deploy the site.

## More documentation

- [Backend documentation](backend/README.md) — API details, database setup, and curl examples.
- [Backend explanation](backend/explanation.md) — source-file walkthrough and beginner-friendly concepts.
