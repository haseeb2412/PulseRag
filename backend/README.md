# PulseRAG Backend

PulseRAG is a document question-answering backend. It accepts PDF and text uploads, extracts and embeds their content, stores the chunks in PostgreSQL with pgvector, and answers questions by retrieving relevant passages and sending them to Gemini with source context.

The repository also contains a React frontend in `frontend/`. It displays document-ingestion progress and streams the question-answering steps from the API.

## Architecture

```mermaid
flowchart LR
    Client[Client or frontend] -->|HTTP| API[Express API]
    API -->|document metadata and retrieval| DB[(Neon PostgreSQL + pgvector)]
    API -->|enqueue upload| Redis[(Redis / BullMQ)]
    Redis --> Worker[Ingestion worker]
    Worker -->|extract, chunk, embed| Gemini[Google Gemini API]
    Worker -->|save chunks and vectors| DB
    API -->|question embedding and answer generation| Gemini
    API -->|similarity search| DB
```

### Request flow

1. A client uploads a file to `POST /documents` using multipart form field `file`.
2. The API calculates a SHA-256 hash, avoids creating a second document record for an identical file, saves a new record as `queued`, and adds an ingestion job to BullMQ.
3. The worker reads the job from Redis, extracts text, splits it into overlapping chunks, requests 768-dimensional embeddings from Gemini, and saves the chunks in Neon.
4. The frontend polls `GET /documents` for BullMQ progress, current queue position, and the document status. The worker reports extraction, chunking, and embedding progress through BullMQ job progress.
5. A client sends a question to `POST /query/stream`. The API streams the question embedding, retrieval, relevance check, and answer-generation stages as server-sent events. `POST /query` remains available for a single JSON response.

## Requirements

- Node.js with npm
- A Neon PostgreSQL database with the `vector` extension
- Redis available at the configured `REDIS_URL`
- A Google Gemini API key

For local development on Windows, Redis can run in Docker Desktop:

```powershell
docker run -d --name pulserag-redis -p 6379:6379 redis:7
```

If the container already exists, start it with `docker start pulserag-redis`.

## Setup

1. Install dependencies:

   ```powershell
   cd backend
   npm install
   ```

2. Create `backend/.env` and set the values below. Keep this file private and do not commit credentials.

   ```env
   DATABASE_URL=postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require
   GEMINI_API_KEY=your_gemini_api_key
   REDIS_URL=redis://127.0.0.1:6379
   PORT=4000
   ```

   The frontend reads `VITE_API_BASE_URL` from `frontend/.env`; set it to `http://localhost:4000` for local development. Restart Vite after changing frontend environment values.

   Use the PostgreSQL connection string for the Neon branch, database, and role you intend to use. A pooled Neon connection string is appropriate for the app's database pool.

3. In the Neon SQL Editor, select that database and initialize pgvector and the tables used by the backend:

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

   The HNSW index is optional for a small development database. The `vector(768)` dimension must match the embedding dimension configured in the ingestion and RAG code.

## Run locally

Run the API and worker in separate terminals from the `backend/` directory. The API accepts requests; the worker consumes queued document-ingestion jobs.

```powershell
npx tsx src/api/server.ts
```

In a second terminal:

```powershell
cd backend
npx tsx src/workers/ingest.worker.ts
```

The API listens on `http://localhost:4000` by default. Set `PORT` to change the port. `backend/package.json` currently does not define npm scripts.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | Returns a basic API status response. |
| `GET` | `/health` | Checks PostgreSQL with `SELECT 1`. |
| `GET` | `/documents` | Lists document records, chunk counts, worker progress, and waiting queue positions. |
| `POST` | `/documents` | Accepts a file upload and queues ingestion. Maximum upload size is 10 MB. |
| `POST` | `/query` | Answers a question using indexed document chunks. |
| `POST` | `/query/stream` | Streams live RAG progress events, then returns the answer and sources. |

### Quick checks

Run from PowerShell with the API and its dependencies running:

```powershell
curl.exe -i http://localhost:4000/
curl.exe -i http://localhost:4000/health
curl.exe -i http://localhost:4000/documents
```

Upload a local PDF or text file (replace the path):

```powershell
curl.exe -i -F "file=@C:\path\to\document.pdf" http://localhost:4000/documents
```

Ask a question after the worker marks the document `completed`:

```powershell
curl.exe -i -H "Content-Type: application/json" -d '{"question":"What is this document about?"}' http://localhost:4000/query
```

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string for Neon. |
| `GEMINI_API_KEY` | Yes for ingestion and queries | Gemini key used for embeddings and answer generation. |
| `REDIS_URL` | No | Redis connection string; defaults to `redis://localhost:6379`. |
| `PORT` | No | API port; defaults to `4000`. |

## Current scope

- PDF files are parsed with `pdf-parse`; other uploaded files are decoded as UTF-8 text.
- Ingestion uses chunks of 800 characters with 150 characters of overlap.
- The API uses in-memory upload buffering and limits files to 10 MB.
- Database schema is currently initialized with SQL in the Neon SQL Editor; there is no migration runner yet.
- Redis is required for queued ingestion. The API can start without a responding worker, but uploads will not finish processing.
- Queue positions describe jobs currently waiting in Redis. A queue job ID is also returned for identifying each ingestion job.
- Query progress is streamed as it happens; document progress is read from BullMQ and refreshed by the frontend while the document is processing.

## More detail

See [explanation.md](explanation.md) for a source-file walkthrough, end-to-end backend overview, and short interview-style Q&A.
