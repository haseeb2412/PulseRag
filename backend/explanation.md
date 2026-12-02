# PulseRAG Backend: Project Explanation

This guide explains how the backend is arranged, what each source file does, and how a request moves through the system. The public setup and endpoint reference is in [README.md](README.md).

## 1. Backend at a glance

PulseRAG is a retrieval-augmented generation (RAG) service. It does not send an entire document collection to the model for every question. Instead, it processes documents once, stores searchable text chunks and their vector embeddings, then retrieves a small set of relevant chunks when a user asks a question.

The backend has three main runtime parts:

1. **Express API** — accepts uploads and questions over HTTP.
2. **BullMQ and Redis** — carry document-ingestion jobs from the API to a background worker.
3. **Neon PostgreSQL with pgvector** — stores document metadata, text chunks, and vector embeddings.

Gemini is used to create embeddings and generate the final answer.

## 2. Repository structure

```text
PulseRag/
├── README.md                    # Public project overview and setup guide
├── explanation.md               # Backend walkthrough and interview Q&A
├── .gitignore                   # Excludes environment secrets and generated files
├── backend/
│   ├── .env                     # Local backend configuration; do not commit
│   ├── package.json             # Dependencies and ESM package setting
│   ├── package-lock.json        # Locked npm dependency versions
│   ├── tsconfig.json            # TypeScript NodeNext configuration
│   └── src/
│       ├── api/server.ts        # HTTP routes and API startup
│       ├── db/pool.ts           # PostgreSQL pool and pgvector setup
│       ├── rag/graph.ts         # Retrieval, relevance grading, and answer graph
│       └── workers/
│           ├── queue.ts         # Redis connection and BullMQ queue
│           └── ingest.worker.ts # Document parsing, chunking, embedding, storage
└── frontend/                    # React UI for upload and live pipeline progress
```

## 3. File-by-file explanation

### `backend/package.json`

Declares the runtime and development packages. Important dependencies include:

- `express`, `cors`, and `multer` for the HTTP API and file uploads.
- `pg` for PostgreSQL connections and `pgvector` for vector serialization and type support.
- `bullmq` and `ioredis` for background job processing through Redis.
- `pdf-parse` for extracting text from PDFs.
- `@google/genai` for Gemini embeddings and generated answers.
- `@langchain/langgraph` for expressing the RAG request as a graph.
- `tsx` for running TypeScript source files during development.

The package is configured as an ES module with `"type": "module"`. There are currently no npm scripts, so development commands invoke `tsx` directly.

### `backend/tsconfig.json`

Configures TypeScript to use `NodeNext` module and resolution rules. That lets source files use `.js` import specifiers while TypeScript resolves them to the corresponding `.ts` files and preserves runtime-compatible ESM imports.

### `backend/.env`

Holds local configuration values such as `DATABASE_URL`, `GEMINI_API_KEY`, `REDIS_URL`, and `PORT`. It contains secrets and must stay out of version control. `pool.ts` loads this file using a path relative to its own source location, so the API and worker can be started from the `backend/` directory.

### `backend/src/db/pool.ts`

Creates and exports a shared `pg.Pool` for PostgreSQL queries. It loads the environment file and fails early if `DATABASE_URL` is missing. It also registers pgvector types on each new client connection so vector values work with the driver.

All API and worker database operations import this pool rather than creating separate ad hoc connections.

### `backend/src/workers/queue.ts`

Creates an ioredis connection and a BullMQ queue called `document-ingestion`. If `REDIS_URL` is not set, it tries `redis://localhost:6379`. The API adds jobs to this queue; the worker consumes them by connecting to the same Redis service and queue name.

### `backend/src/workers/ingest.worker.ts`

Starts a BullMQ worker with concurrency set to two jobs. For each job it:

1. Reads the document ID, MIME type, and base64-encoded file contents from the job.
2. Sets the document status to `processing`.
3. Extracts PDF text with `pdf-parse`, or treats a non-PDF upload as UTF-8 text.
4. Normalizes whitespace and divides the text into 800-character chunks with 150-character overlap.
5. Requests a 768-dimensional embedding from Gemini for each chunk.
6. Inserts each content chunk and its embedding into `document_chunks`.
7. Publishes stage, percentage, message, and chunk counts as BullMQ job progress so the API and frontend can show what is happening.
8. Sets the document status to `completed`, or `failed` if processing throws an error.

BullMQ is configured to retry a failed upload job up to three attempts by the API enqueue call.

### `backend/src/rag/graph.ts`

Defines the graph that answers a question. Its shared state carries the question, retrieved chunks, relevance decision, answer, and trace events. It also emits live progress events to the streaming API route. The graph has four nodes:

- **retrieve** — embeds the question and selects up to four nearest chunks using pgvector cosine distance; reports when retrieval finishes.
- **grade** — checks whether the best returned similarity score is at least `0.45` and reports the match strength.
- **generate** — when relevant context exists, reports that generation started, then asks Gemini to answer from that context and cite sources as `[Source N]`.
- **fallback** — reports that context was not strong enough and returns a no-context message.

`runRagGraph(question)` invokes the graph and returns an answer, retrieved sources, and a trace of the processing steps.

### `backend/src/api/server.ts`

Creates and starts the Express application. It enables CORS and JSON parsing, configures in-memory multipart upload handling with a 10 MB limit, and exposes the API routes:

- `GET /` returns a basic service status.
- `GET /health` runs `SELECT 1` against PostgreSQL and reports success or failure.
- `GET /documents` returns document metadata, chunk counts, BullMQ progress, queue job IDs, and waiting queue positions when Redis is available.
- `POST /documents` hashes an uploaded file, returns an existing record for duplicate content, or writes a queued document record and adds a uniquely identifiable ingestion job.
- `POST /query/stream` emits server-sent events for the query steps, then sends the final answer and sources.
- `POST /query` validates the question and invokes the RAG graph.

The server listens on `PORT`, defaulting to `4000`.

## 4. Database model

The backend expects two tables in the selected Neon database:

### `documents`

Stores one row per unique uploaded file. Its SHA-256 hash supports duplicate detection. The `status` field tracks ingestion progress (`queued`, `processing`, `completed`, or `failed`), and `created_at` supports listing recent documents.

### `document_chunks`

Stores the text segments derived from a document. Each row belongs to a document, has a chunk index, and contains a 768-dimensional vector embedding. The foreign key allows associated chunks to be removed when a document is deleted.

The `vector` extension must be enabled in the same database. The SQL schema setup is included in the root [README.md](README.md).

## 5. End-to-end backend walkthrough

### Document ingestion

```text
Client
  → POST /documents with a file
  → API computes SHA-256 and writes documents(status = queued)
  → API publishes a BullMQ job to Redis
  → Worker reads the job and extracts text
  → Worker chunks text and requests Gemini embeddings
  → Worker stores text + vectors in document_chunks
  → Worker marks the document completed
```

The upload request returns before the background job completes. The frontend polls `GET /documents` to observe status, progress, and waiting position. A queue job ID identifies the job; it is different from its current queue position.

### Question answering

```text
Client
  → POST /query/stream with a question
  → API streams progress events as they happen
  → RAG graph embeds the question with Gemini
  → PostgreSQL/pgvector finds the four closest chunks
  → Relevance node checks and reports the top similarity score
  → Gemini generates a source-cited answer, or fallback responds
  → API streams the answer, sources, and trace
```

## 6. Running the backend locally

Start Redis and configure `backend/.env` first. Initialize the Neon schema using the SQL in the root README. Install dependencies with `npm install` from the `backend/` directory.

Start the API in one terminal from `backend/`:

```powershell
npm run dev
```

Start the worker in another terminal from `backend/`:

```powershell
npx tsx src/workers/ingest.worker.ts
```

The API may start when Redis is unavailable, but the ingestion queue will report connection errors and document processing will not work until Redis is reachable. The `/health` route checks PostgreSQL, not Redis or Gemini. Set `VITE_API_BASE_URL=http://localhost:4000` in `frontend/.env` and restart Vite to connect the frontend to this API.

## 7. Project overview

PulseRAG's backend turns uploaded documents into searchable knowledge. Express handles the synchronous HTTP interface, Redis and BullMQ move slow ingestion work into a separate worker, Neon stores durable document data and vectors, and Gemini provides the embedding and language-model capabilities. LangGraph makes the query flow explicit: retrieve context, decide if it is relevant, and generate a cited response or a safe fallback.

The API and worker are separate processes but share configuration, the PostgreSQL pool implementation, and the ingestion queue name. That separation allows file processing to happen asynchronously without keeping the upload request open while PDF parsing and embedding calls run.

## 8. Short interview Q&A

**Interviewer:** What does RAG mean here?

**Developer:** Retrieval-augmented generation. We retrieve relevant document chunks from PostgreSQL and provide them as context to Gemini when answering a question.

**Interviewer:** Why use a background worker for uploads?

**Developer:** PDF parsing and embedding calls can take time. The API queues the job and responds quickly; a separate worker processes it asynchronously.

**Interviewer:** What is Redis doing in this project?

**Developer:** Redis is the BullMQ job backend. It stores and coordinates queued document-ingestion jobs between the API and worker.

**Interviewer:** Why store embeddings in pgvector?

**Developer:** It lets us store vector representations alongside the document data in PostgreSQL and search for chunks by vector similarity.

**Interviewer:** How does the backend avoid indexing the same file twice?

**Developer:** It computes a SHA-256 hash of the uploaded bytes and checks the unique `sha256_hash` before inserting a document.

**Interviewer:** What happens when retrieved chunks are not relevant?

**Developer:** The graph checks the top similarity score. If it is below the configured threshold, it returns a fallback instead of asking Gemini to answer without useful document context.

**Interviewer:** What are the main external dependencies?

**Developer:** Neon PostgreSQL with pgvector, Redis, and the Gemini API. The API, worker, and frontend are application code; those services provide storage, job coordination, and model calls.

## 9. Simple explanation: what happens when the API is used?

Think of the backend as a small office that takes in documents, files them away, and answers questions about them.

### When someone uploads a document

1. The frontend or a tool such as `curl` sends a file to the API.
2. **Express** receives the request. **Multer** handles the uploaded file and keeps it in memory temporarily.
3. The API makes a fingerprint of the file using SHA-256. If the same file was uploaded before, it returns the existing record.
4. **PostgreSQL** saves basic information about the document, such as its filename and status.
5. **BullMQ** puts a job in a queue, and **Redis** keeps that job until the worker can process it. The API can respond while the longer work happens in the background.
6. The **worker** takes the job. **pdf-parse** reads text from PDFs; other uploads are read as text.
7. The worker splits the text into small, overlapping pieces. **Gemini** turns each piece into a list of numbers that represents its meaning. That list is called an embedding.
8. **pgvector** helps save and search those number lists in PostgreSQL. The worker stores each text piece and its embedding, then updates the document status.

### When someone asks a question

1. The API receives the question.
2. **Gemini** turns the question into an embedding, in the same way it did for the document pieces.
3. **PostgreSQL with pgvector** finds the stored pieces whose meanings are closest to the question.
4. The backend checks whether the best matches seem relevant. If they do, **Gemini** uses those pieces to write an answer. Otherwise, the backend says it could not find enough relevant information.
5. The API sends the answer and source information back to the caller.

### What the main libraries do, in everyday terms

- **Express** receives API requests and sends responses.
- **Multer** accepts uploaded files.
- **BullMQ and Redis** keep track of background jobs and pass them to the worker.
- **`pg`** lets the backend talk to PostgreSQL.
- **pgvector** stores and searches embeddings in PostgreSQL.
- **`pdf-parse`** extracts text from PDF files.
- **Gemini** turns text into embeddings and writes answers.
- **LangGraph** organizes the question-answering steps.

The API does not answer from the whole PDF directly. The worker prepares and saves the document first. Later, the API finds the most useful pieces and asks Gemini to answer using them.
