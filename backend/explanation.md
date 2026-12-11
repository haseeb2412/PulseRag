# PulseRAG Backend: A Simple Explanation

## 1. What the backend does

The backend takes a document, reads it, saves useful sections, and makes those sections searchable. When someone asks a question, it looks up the most relevant sections and asks Gemini to write an answer from them.

The API does document preparation during the upload request. PostgreSQL saves the current step, so the frontend can show what is happening while that request is still running.

## 2. The project structure

```text
backend/
├── src/
│   ├── api/
│   │   ├── server.ts          HTTP routes for health, uploads, documents, and questions
│   │   └── dev-server.ts      Starts the API for local development
│   ├── db/
│   │   └── pool.ts            Connects to Neon PostgreSQL and registers pgvector
│   ├── rag/
│   │   └── graph.ts           Finds passages and creates grounded answers
│   ├── services/
│   │   └── ingest.ts          Reads files, splits text, embeds passages, and saves progress
│   └── server.ts              Express app entry point used by Vercel
├── package.json               Backend dependencies and commands
└── vercel.json                Vercel function settings
```

The frontend is in `frontend/`. It uploads documents, checks `GET /documents` for saved progress, and displays question-answering events as they arrive.

## 3. What each important file does

### `backend/src/server.ts`

Exports the Express application so Vercel can serve it as an API function.

### `backend/src/api/dev-server.ts`

Starts that same Express application on the local port (normally 4000) while developing.

### `backend/src/api/server.ts`

Defines the HTTP routes:

- `GET /` reports that the API is running.
- `GET /health` checks the PostgreSQL connection.
- `GET /documents` returns document details, passage counts, and the latest saved progress.
- `POST /documents` checks a file fingerprint, records the document, and calls the ingestion service. The response arrives after the file is prepared.
- `POST /query` returns an answer as JSON.
- `POST /query/stream` sends question-processing updates and the final answer as server-sent events.

Multer accepts the uploaded file in memory and limits it to 10 MB. SHA-256 identifies identical file contents, even if the same file has a different name.

### `backend/src/services/ingest.ts`

Does the document preparation work directly for the upload route:

1. Reads PDF text with `pdf-parse`, or decodes a text/Markdown file as UTF-8.
2. Cleans the text and splits it into overlapping passages.
3. Asks Gemini to turn each passage into a 768-number embedding.
4. Saves the passage and embedding in PostgreSQL.
5. Updates the document's progress and status in PostgreSQL at each step.

If processing fails, the service records the failed stage and error message. Uploading the same file again can retry an unfinished or failed record.

### `backend/src/db/pool.ts`

Creates the shared PostgreSQL connection pool using `DATABASE_URL`. It also registers pgvector so JavaScript can send and receive vector values correctly.

### `backend/src/rag/graph.ts`

Runs the question-answering logic as a LangGraph workflow:

1. **Retrieve:** Gemini embeds the question, then PostgreSQL/pgvector finds the closest passages from completed documents.
2. **Check:** The graph checks whether the best passage is relevant enough.
3. **Answer:** If relevant, Gemini writes an answer using the passages. Otherwise, the graph returns a safe no-context response.

The graph reports progress events to the streaming API route and returns sources and a trace with the answer.

## 4. Libraries and why the project uses them

| Library or service | Simple purpose |
| --- | --- |
| Express | Defines the backend's URLs and handles HTTP requests. |
| Multer | Receives uploaded files. |
| `pg` | Connects Node.js to PostgreSQL. |
| `pgvector` | Converts embeddings into a format PostgreSQL can store and compare. |
| `pdf-parse` | Extracts text from PDF files. |
| Google GenAI SDK | Sends passage/question text to Gemini for embeddings and answers. |
| LangGraph | Makes the question-answering steps explicit and connected. |
| Neon | Hosts the PostgreSQL database online. |

## 5. The document flow, step by step

```text
Browser selects a file
  → Sends it to POST /documents
  → API creates a SHA-256 fingerprint
  → API checks PostgreSQL for the same fingerprint
  → API records the current processing stage
  → API extracts text and splits it into passages
  → Gemini creates an embedding for each passage
  → PostgreSQL stores passages, vectors, and progress
  → API returns the finished document
```

The frontend refreshes `GET /documents` while the upload is running. It reads the saved progress from PostgreSQL and updates the visible steps. The upload request stays open until processing finishes; this makes the flow simpler, but the hosting service must allow enough time for the request to finish.

## 6. What RAG and the database words mean

- **RAG** means Retrieval-Augmented Generation. The application first retrieves related information from your documents, then gives that information to an AI model to help create an answer.
- **PostgreSQL** is the database. PulseRAG uses it for documents, text passages, and progress.
- **Neon** is the hosted PostgreSQL service used by this project.
- **Vector** is a list of numbers that represents the meaning of text.
- **Embedding** is the vector Gemini creates from a passage or question.
- **pgvector** is a PostgreSQL extension that stores vectors and compares them to find similar meanings.
- **SHA-256 fingerprint** is a repeatable identifier calculated from a file's contents. Matching fingerprints let the app recognize a repeated upload.
- **Server-sent events (SSE)** let the API stream question-answering updates to the browser over one HTTP response.

## 7. Run the backend locally

1. Create `backend/.env` with `DATABASE_URL`, `GEMINI_API_KEY`, and optionally `PORT`.
2. Initialize the database with the SQL in the root [README](../README.md). If your tables already exist, add `documents.progress` using the migration there.
3. In the `backend/` folder, run `npm ci` and then `npm run dev`.
4. Set `VITE_API_BASE_URL=http://localhost:4000` in `frontend/.env`, then start the frontend with `npm run dev` from `frontend/`.
5. Check `http://localhost:4000/health` and upload a small PDF or text file in the workspace.

## 8. Whole project overview

The frontend is where a person uploads and asks questions. The Express API handles those requests. During upload, the API identifies the file, reads it, splits it into passages, asks Gemini for embeddings, and saves everything plus progress to Neon PostgreSQL. Later, LangGraph uses Gemini and pgvector to retrieve relevant passages and create a grounded answer. The user sees the document steps, the question workflow, and the source passages in the frontend.

## 9. Short interview discussion

**Interviewer:** What problem does PulseRAG solve?

**Developer:** It lets people ask questions about their own PDFs and text files and receive answers based on the saved document passages.

**Interviewer:** What happens when a file is uploaded?

**Developer:** The API fingerprints it, extracts its text, splits it into passages, creates embeddings with Gemini, and saves the passages and progress in PostgreSQL.

**Interviewer:** Why save embeddings?

**Developer:** They let the database find passages with a similar meaning to a question, even if the question uses different words.

**Interviewer:** What does pgvector add?

**Developer:** It lets PostgreSQL store and compare the embedding vectors used for meaning-based search.

**Interviewer:** How does the app avoid repeating the same document?

**Developer:** It calculates a SHA-256 fingerprint from the file contents and checks for that fingerprint before creating another completed document.

**Interviewer:** How does the app show upload progress?

**Developer:** The API saves the current stage and percentage in the document's PostgreSQL progress field. The frontend refreshes the document list and displays those values.

**Interviewer:** What happens when a question is asked?

**Developer:** The API embeds the question, retrieves similar passages, checks their relevance, and asks Gemini to answer using the useful passages. It returns the answer with sources.

**Interviewer:** What does LangGraph do?

**Developer:** It connects the question steps—retrieval, relevance checking, answer generation, and fallback—into a clear workflow.

**Interviewer:** What is one tradeoff in the current design?

**Developer:** The upload request remains open while the file is processed. That keeps the architecture simple, but a large file or slow model call can exceed a hosting timeout.
