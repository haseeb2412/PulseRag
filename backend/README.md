# PulseRAG Backend

The backend accepts document uploads, processes them in the upload request, stores the progress and searchable passages in Neon PostgreSQL, and answers questions using retrieved context and Gemini.

## Architecture

```mermaid
flowchart LR
    FE[React frontend] -->|HTTP upload or question| API[Express API]
    API -->|Document state and progress| DB[(Neon PostgreSQL + pgvector)]
    API -->|Extract text, chunk, embed| Gemini[Google Gemini API]
    API -->|Vector similarity search| DB
    API -->|Stream answer and sources| FE
```

### Document request

1. The frontend sends a PDF or text file to `POST /documents`.
2. The API computes a SHA-256 fingerprint. If the same file is already complete, it returns the existing document. An unfinished or failed record can be retried by uploading that file again.
3. The API records the document and its current processing stage in PostgreSQL.
4. The API extracts text, divides it into overlapping passages, requests one embedding per passage from Gemini, and saves passage text and vectors in Neon.
5. The API marks the document complete. While it works, the frontend refreshes `GET /documents` and displays the progress stored in PostgreSQL.

The upload request stays open until processing completes. The API handles the full document flow in that request.

### Question request

The client sends a question to `POST /query/stream`. LangGraph embeds it, searches PostgreSQL with pgvector, checks relevance, and asks Gemini to answer from the retrieved passages. The API streams progress events, the answer, and source passages back to the client.

## Requirements

- Node.js 22 or later and npm
- Neon PostgreSQL with the `vector` extension
- A Google Gemini API key

## Setup

1. Install dependencies from `backend/`:

   ```powershell
   cd backend
   npm ci
   ```

2. Create `backend/.env` and fill in your private credentials:

   ```env
   DATABASE_URL=postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require
   GEMINI_API_KEY=your_gemini_api_key
   PORT=4000
   ```

   The frontend's local `VITE_API_BASE_URL` should be `http://localhost:4000`.

3. Initialize the database using the SQL below in the Neon SQL Editor:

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

   If your tables already exist, add the new progress field before running this version:

   ```sql
   ALTER TABLE documents
     ADD COLUMN IF NOT EXISTS progress JSONB NOT NULL DEFAULT '{}'::jsonb;
   ```

## Run locally

Start the backend from `backend/`:

```powershell
npm run dev
```

Start the frontend in a second terminal:

```powershell
cd frontend
npm run dev
```

The API listens on `http://localhost:4000` unless `PORT` is changed.

## Verify and upload

```powershell
curl.exe -i http://localhost:4000/
curl.exe -i http://localhost:4000/health
curl.exe -i http://localhost:4000/documents
```

Upload a file, replacing the path with a local PDF or text file:

```powershell
curl.exe -i -F "file=@C:\path\to\document.pdf" http://localhost:4000/documents
```

The API responds when processing has finished. A successful new upload returns HTTP `201`; an already completed duplicate returns HTTP `200`.

## API routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | Basic API status. |
| `GET` | `/health` | Checks Neon with `SELECT 1`. |
| `GET` | `/documents` | Lists document status, progress, and passage count. |
| `POST` | `/documents` | Processes a PDF or text upload (maximum 10 MB). |
| `POST` | `/query` | Returns an answer in JSON. |
| `POST` | `/query/stream` | Streams question-processing steps and the answer. |

## Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Neon PostgreSQL connection string. |
| `GEMINI_API_KEY` | Yes | Gemini embeddings and answer generation. |
| `PORT` | No | Local API port; defaults to `4000`. |

## Operational limits

- PDF files are read with `pdf-parse`; text and Markdown files are decoded as UTF-8.
- Text is split into passages of 800 characters with 150 characters of overlap.
- Uploads are buffered in memory and limited to 10 MB.
- Progress is persisted in the `documents.progress` JSONB field.
- The HTTP upload request remains active until all passage embeddings are saved. On Vercel it must finish within the function execution limit.
- Query retrieval only searches passages belonging to completed documents.

See [explanation.md](explanation.md) for the source-file walkthrough, simple concept descriptions, and interview-style discussion.
