import { useEffect, useState, type FormEvent } from "react";
import "./App.css";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:4000";

interface IngestionProgress {
  stage: string;
  percent?: number;
  message?: string;
  completedChunks?: number;
  totalChunks?: number;
  chunksStored?: number;
  failedDuring?: string;
}

interface DocumentItem {
  id: number;
  filename: string;
  sha256_hash: string;
  status: string;
  chunk_count: number;
  created_at: string;
  queueJobId?: string | null;
  queuePosition?: number | null;
  progress?: IngestionProgress;
}

interface QuerySource {
  id: number;
  filename: string;
  content: string;
  similarity: number;
}

interface QueryResponse {
  answer: string;
  sources: QuerySource[];
  trace: string[];
}

interface QueryProgress {
  type: "progress";
  stage: string;
  message: string;
  chunkCount?: number;
  similarity?: number;
  relevant?: boolean;
}

type QueryStreamMessage =
  | QueryProgress
  | ({ type: "complete" } & QueryResponse)
  | { type: "error"; message: string };

const INGESTION_STEPS = [
  { key: "fingerprint", title: "Fingerprint", detail: "Check file identity" },
  { key: "queued", title: "Queue", detail: "Hand off the work" },
  { key: "extracting", title: "Read text", detail: "Open the document" },
  { key: "chunking", title: "Split text", detail: "Make small passages" },
  { key: "embedding", title: "Understand", detail: "Create and save vectors" },
  { key: "completed", title: "Ready", detail: "Ask questions" },
];

const STAGE_INDEX: Record<string, number> = {
  fingerprint: 0,
  queued: 1,
  extracting: 2,
  chunking: 3,
  embedding: 4,
  completed: 5,
};

function getDocumentStepIndex(document: DocumentItem) {
  if (document.status === "completed") return INGESTION_STEPS.length - 1;
  const stage = document.status === "failed"
    ? document.progress?.failedDuring ?? "queued"
    : document.progress?.stage ?? document.status;
  return STAGE_INDEX[stage] ?? (document.status === "processing" ? 2 : 1);
}

function readStreamMessage(block: string): QueryStreamMessage | null {
  const data = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  if (!data) return null;
  return JSON.parse(data) as QueryStreamMessage;
}

export function App() {
  const [apiStatus, setApiStatus] = useState<"checking" | "online" | "offline">("checking");
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadNotice, setUploadNotice] = useState("");
  const [uploadError, setUploadError] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [question, setQuestion] = useState("");
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryResult, setQueryResult] = useState<QueryResponse | null>(null);
  const [queryEvents, setQueryEvents] = useState<QueryProgress[]>([]);
  const [queryError, setQueryError] = useState("");

  async function checkHealth() {
    try {
      const response = await fetch(`${API_BASE}/health`);
      setApiStatus(response.ok ? "online" : "offline");
    } catch {
      setApiStatus("offline");
    }
  }

  async function loadDocuments() {
    try {
      const response = await fetch(`${API_BASE}/documents`);
      if (!response.ok) return;
      const data = await response.json();
      setDocuments(data.documents ?? []);
    } catch {
      // The next poll will retry while the API starts or reconnects.
    }
  }

  useEffect(() => {
    void checkHealth();
    void loadDocuments();
    const interval = window.setInterval(() => {
      void checkHealth();
      void loadDocuments();
    }, 1500);
    return () => window.clearInterval(interval);
  }, []);

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFile) return;

    setUploading(true);
    setUploadNotice("");
    setUploadError(false);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      const response = await fetch(`${API_BASE}/documents`, { method: "POST", body: formData });
      const data = await response.json();

      if (!response.ok) {
        setUploadError(true);
        setUploadNotice(data.error || "The upload could not be queued.");
      } else if (data.deduplicated) {
        setUploadNotice(`This file is already in your library: ${data.document.filename}`);
      } else {
        setUploadNotice(
          `File received. Queue ticket ${data.queueJobId ?? `document-${data.document.id}`} is waiting for the worker.`
        );
      }

      await loadDocuments();
    } catch (error) {
      setUploadError(true);
      setUploadNotice(`Could not reach the API: ${String(error)}`);
    } finally {
      setUploading(false);
    }
  }

  async function handleQuery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question.trim()) return;

    setQueryLoading(true);
    setQueryResult(null);
    setQueryEvents([]);
    setQueryError("");

    try {
      const response = await fetch(`${API_BASE}/query/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: question.trim() }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `The query failed (${response.status})`);
      }
      if (!response.body) throw new Error("This browser could not open the live query stream.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let completed = false;

      const handleBlock = (block: string) => {
        const message = readStreamMessage(block);
        if (!message) return;
        if (message.type === "progress") {
          setQueryEvents((current) => [...current, message]);
        } else if (message.type === "complete") {
          setQueryResult({ answer: message.answer, sources: message.sources, trace: message.trace });
          completed = true;
        } else {
          throw new Error(message.message);
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        let boundary = buffer.indexOf("\n\n");
        while (boundary >= 0) {
          handleBlock(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf("\n\n");
        }
        if (done) break;
      }
      if (buffer.trim()) handleBlock(buffer);
      if (!completed) throw new Error("The query stream ended before an answer arrived.");
    } catch (error) {
      setQueryError(error instanceof Error ? error.message : String(error));
    } finally {
      setQueryLoading(false);
    }
  }

  return (
    <div className="pulse-app">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">P</div>
          <div>
            <p className="eyebrow">DOCUMENT INTELLIGENCE WORKSPACE</p>
            <h1>PulseRAG <span>Studio</span></h1>
            <p className="brand-caption">Follow every step from file to answer.</p>
          </div>
        </div>
        <div className={`api-status api-status--${apiStatus}`} role="status">
          <span className="status-light" />
          API {apiStatus === "checking" ? "checking" : apiStatus}
        </div>
      </header>

      <main className="workspace-grid">
        <section className="workspace-panel ingestion-panel">
          <div className="panel-heading">
            <div className="panel-number">01</div>
            <div className="panel-title">
              <p className="eyebrow">BUILD YOUR KNOWLEDGE BASE</p>
              <h2>Bring in a document</h2>
              <p>Watch the worker prepare it for questions.</p>
            </div>
            <span className="item-count">{documents.length} FILES</span>
          </div>

          <form className="upload-form" onSubmit={handleUpload}>
            <label className={`file-picker${selectedFile ? " file-picker--selected" : ""}`}>
              <input
                type="file"
                accept=".pdf,.txt,.md"
                onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)}
              />
              <span className="file-picker-icon" aria-hidden="true">↑</span>
              <span className="file-picker-copy">
                <strong>{selectedFile?.name ?? "Choose a document to begin"}</strong>
                <small>PDF, TXT, or Markdown · up to 10 MB</small>
              </span>
              <span className="browse-label">Browse</span>
            </label>
            <button className="primary-button" type="submit" disabled={!selectedFile || uploading}>
              {uploading ? "Sending file…" : "Upload document"}
              <span aria-hidden="true">↗</span>
            </button>
          </form>

          {uploadNotice && (
            <div className={`upload-notice${uploadError ? " upload-notice--error" : ""}`} role="status">
              <span aria-hidden="true">{uploadError ? "!" : "✓"}</span>
              <p>{uploadNotice}</p>
            </div>
          )}

          <div className="library-heading">
            <div>
              <h3>Ingestion activity</h3>
              <p>Each card follows real worker progress.</p>
            </div>
            <span className="live-label"><span /> LIVE</span>
          </div>

          <div className="document-list">
            {documents.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state-icon" aria-hidden="true">＋</span>
                <strong>Your library is waiting</strong>
                <p>Choose a document above to start its journey.</p>
              </div>
            ) : (
              documents.map((document) => {
                const currentStep = getDocumentStepIndex(document);
                const failed = document.status === "failed";
                const done = document.status === "completed";
                return (
                  <article className="document-card" key={document.id}>
                    <div className="document-card-heading">
                      <div className="document-symbol" aria-hidden="true">▤</div>
                      <div className="document-identity">
                        <h4 title={document.filename}>{document.filename}</h4>
                        <p>FILE #{document.id} <span>·</span> SHA-256 <code>{document.sha256_hash.slice(0, 12)}…</code></p>
                      </div>
                      <span className={`document-status document-status--${document.status}`}>
                        {document.status}
                      </span>
                    </div>

                    <div className="queue-ticket">
                      <span>{document.status === "queued" ? "QUEUE POSITION" : "QUEUE JOB"}</span>
                      <strong>
                        {document.status === "queued" && document.queuePosition
                          ? `#${document.queuePosition}`
                          : document.status === "processing"
                            ? "Worker active"
                            : document.queueJobId ?? "Not available"}
                      </strong>
                      <small>{document.queueJobId ?? `Document ${document.id}`}</small>
                    </div>

                    <div className="progress-caption">
                      <span className={`progress-orb${failed ? " progress-orb--failed" : done ? " progress-orb--done" : ""}`}>
                        {failed ? "!" : done ? "✓" : "✦"}
                      </span>
                      <p>{document.progress?.message ?? "Waiting for the ingestion worker"}</p>
                      <strong>{document.progress?.percent ?? 0}%</strong>
                    </div>
                    <div
                      className="progress-track"
                      role="progressbar"
                      aria-label={`Ingestion progress for ${document.filename}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={document.progress?.percent ?? 0}
                    >
                      <span
                        className={failed ? "progress-fill progress-fill--failed" : "progress-fill"}
                        style={{ width: `${Math.max(0, Math.min(100, document.progress?.percent ?? 0))}%` }}
                      />
                    </div>

                    <ol className="ingestion-steps">
                      {INGESTION_STEPS.map((step, index) => {
                        const isFailedStep = failed && index === currentStep;
                        const state = isFailedStep
                          ? "failed"
                          : done || index < currentStep
                            ? "done"
                            : index === currentStep
                              ? "active"
                              : "waiting";
                        return (
                          <li className={`ingestion-step ingestion-step--${state}`} key={step.key}>
                            <span className="step-marker">{state === "done" ? "✓" : state === "failed" ? "!" : index + 1}</span>
                            <span className="step-copy">
                              <strong>{step.title}</strong>
                              <small>{step.detail}</small>
                            </span>
                          </li>
                        );
                      })}
                    </ol>

                    <div className="document-footer">
                      <span>{document.progress?.completedChunks ?? document.chunk_count} passages saved</span>
                      <span>{document.progress?.totalChunks ? `${document.progress.totalChunks} total` : ""}</span>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>

        <section className="workspace-panel query-panel">
          <div className="panel-heading">
            <div className="panel-number panel-number--mint">02</div>
            <div className="panel-title">
              <p className="eyebrow">ASK YOUR KNOWLEDGE BASE</p>
              <h2>Find an answer</h2>
              <p>See how the agent finds and uses context.</p>
            </div>
          </div>

          <form className="query-form" onSubmit={handleQuery}>
            <label className="visually-hidden" htmlFor="question-input">Your question</label>
            <input
              id="question-input"
              type="text"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask something about your documents…"
            />
            <button className="ask-button" type="submit" disabled={!question.trim() || queryLoading}>
              {queryLoading ? "Working…" : "Ask Pulse"}
              <span aria-hidden="true">↗</span>
            </button>
          </form>

          <div className="query-flow-heading">
            <div>
              <h3>Answer journey</h3>
              <p>{queryLoading ? "Following the live backend steps" : "The steps appear here as they happen"}</p>
            </div>
            {queryLoading && <span className="thinking-indicator"><i /> THINKING</span>}
          </div>

          {queryEvents.length > 0 ? (
            <ol className="query-timeline" aria-live="polite">
              {queryEvents.map((event, index) => {
                const workingOnEvent =
                  queryLoading &&
                  index === queryEvents.length - 1 &&
                  ["question_embedding", "answer_generation"].includes(event.stage);
                return (
                <li className={`query-event${workingOnEvent ? " query-event--active" : ""}`} key={`${event.stage}-${index}`}>
                  <span className="query-event-marker">{workingOnEvent ? "…" : index + 1}</span>
                  <div>
                    <strong>{event.message}</strong>
                    {event.chunkCount !== undefined && <small>{event.chunkCount} passages matched</small>}
                    {event.similarity !== undefined && (
                      <small>Match strength {event.similarity.toFixed(2)} · {event.relevant ? "context accepted" : "context not strong enough"}</small>
                    )}
                  </div>
                  {!workingOnEvent && <span className="event-check">✓</span>}
                </li>
                );
              })}
              {queryLoading && <li className="query-event query-event--active"><span className="query-event-marker">…</span><div><strong>Working on the next step</strong><small>Waiting for the backend</small></div></li>}
            </ol>
          ) : (
            <div className="query-empty-state">
              <div className="query-orbit" aria-hidden="true"><span>✦</span></div>
              <strong>Your answer will take shape here</strong>
              <p>Ask a question to watch retrieval, relevance checks, and answer generation.</p>
            </div>
          )}

          {queryError && <div className="query-error" role="alert">{queryError}</div>}

          {queryResult && (
            <div className="answer-card">
              <div className="answer-heading"><span>✦</span><div><p className="eyebrow">PULSERAG RESPONSE</p><h3>Here’s what I found</h3></div></div>
              <p className="answer-text">{queryResult.answer}</p>
              {queryResult.sources?.length > 0 && (
                <div className="source-list">
                  <h4>Document passages used</h4>
                  {queryResult.sources.map((source, index) => (
                    <details className="source-card" key={`${source.id}-${index}`}>
                      <summary>
                        <span><b>{String(index + 1).padStart(2, "0")}</b> {source.filename}</span>
                        <small>{Number(source.similarity).toFixed(2)} match</small>
                      </summary>
                      <p>{source.content}</p>
                    </details>
                  ))}
                </div>
              )}
              {queryResult.trace?.length > 0 && (
                <p className="technical-trace">Backend trace: {queryResult.trace.join(" → ")}</p>
              )}
            </div>
          )}
        </section>
      </main>

      <footer className="workspace-footer">
        <span>PulseRAG <b>·</b> documents become searchable knowledge</span>
        <span>Connected to <code>{API_BASE}</code></span>
      </footer>
    </div>
  );
}

export default App;
