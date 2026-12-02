import { useEffect, useState, type FormEvent } from "react";
import "./App.css";

const API_BASE = "http://localhost:4000";

interface DocumentItem {
  id: number;
  filename: string;
  sha256_hash: string;
  status: string;
  chunk_count: number;
  created_at: string;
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

export function App() {
  const [apiStatus, setApiStatus] = useState<"checking" | "online" | "offline">("checking");
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string>("");
  const [uploading, setUploading] = useState(false);

  const [question, setQuestion] = useState("");
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryResult, setQueryResult] = useState<QueryResponse | null>(null);

  async function checkHealth() {
    try {
      const res = await fetch(`${API_BASE}/health`);
      setApiStatus(res.ok ? "online" : "offline");
    } catch {
      setApiStatus("offline");
    }
  }

  async function loadDocuments() {
    try {
      const res = await fetch(`${API_BASE}/documents`);
      if (!res.ok) return;
      const data = await res.json();
      setDocuments(data.documents ?? []);
    } catch {
      // Ignore transient poll errors while backend starts
    }
  }

  useEffect(() => {
    checkHealth();
    loadDocuments();
    const interval = setInterval(() => {
      checkHealth();
      loadDocuments();
    }, 4000);
    return () => clearInterval(interval);
  }, []);

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!selectedFile) return;

    setUploading(true);
    setUploadNotice("");
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);

      const res = await fetch(`${API_BASE}/documents`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();

      if (!res.ok) {
        setUploadNotice(data.error || "Upload failed");
      } else if (data.deduplicated) {
        setUploadNotice(`Deduplicated (SHA-256 match): ${data.document.filename}`);
      } else {
        setUploadNotice(`Queued for ingestion (ID #${data.document.id}): ${data.document.filename}`);
      }

      await loadDocuments();
    } catch (err) {
      setUploadNotice(`Upload error: ${String(err)}`);
    } finally {
      setUploading(false);
    }
  }

  async function handleQuery(e: FormEvent) {
    e.preventDefault();
    if (!question.trim()) return;

    setQueryLoading(true);
    try {
      const res = await fetch(`${API_BASE}/query`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      const data = await res.json();
      setQueryResult(data);
    } finally {
      setQueryLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <header className="max-w-6xl mx-auto flex items-center justify-between border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">PulseRAG Console</h1>
          <p className="text-xs text-slate-400">
            Async Queue Ingestion • SHA-256 Idempotency • pgvector • LangGraph Agent
          </p>
        </div>
        <span className="px-3 py-1 rounded-full text-xs font-medium bg-slate-900 border border-slate-700">
          API: {apiStatus}
        </span>
      </header>

      <main className="max-w-6xl mx-auto mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-200">1. Document Ingestion & Queue</h2>

          <form onSubmit={handleUpload} className="flex flex-col sm:flex-row gap-3">
            <input
              type="file"
              accept=".pdf,.txt,.md"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-800 file:text-slate-100 hover:file:bg-slate-700"
            />
            <button
              type="submit"
              disabled={!selectedFile || uploading}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
            >
              {uploading ? "Uploading..." : "Ingest"}
            </button>
          </form>

          {uploadNotice && (
            <div className="text-xs px-3 py-2 rounded-lg bg-slate-800/90 border border-slate-700 text-slate-200">
              {uploadNotice}
            </div>
          )}

          <div className="space-y-2 max-h-80 overflow-y-auto">
            {documents.length === 0 ? (
              <p className="text-xs text-slate-400">No documents indexed yet.</p>
            ) : (
              documents.map((doc) => (
                <div
                  key={doc.id}
                  className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-200 truncate">{doc.filename}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      SHA-256: {doc.sha256_hash.slice(0, 12)}... • Chunks: {doc.chunk_count}
                    </p>
                  </div>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0">
                    {doc.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-200">2. Agentic RAG Query & Graph Trace</h2>

          <form onSubmit={handleQuery} className="flex gap-2">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask a question about your uploaded documents..."
              className="flex-1 px-3 py-2 rounded-lg text-xs bg-slate-950 border border-slate-800 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
            />
            <button
              type="submit"
              disabled={!question.trim() || queryLoading}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
            >
              {queryLoading ? "Running..." : "Ask"}
            </button>
          </form>

          {queryResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {queryResult.trace?.map((step, i) => (
                  <span
                    key={i}
                    className="text-[11px] px-2 py-0.5 rounded bg-indigo-950/80 border border-indigo-800/60 text-indigo-200"
                  >
                    {step}
                  </span>
                ))}
              </div>

              <div className="p-3 rounded-lg bg-slate-950/80 border border-slate-800 text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                {queryResult.answer}
              </div>

              {queryResult.sources?.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-slate-400">Retrieved Chunks</p>
                  {queryResult.sources.map((src, i) => (
                    <div
                      key={i}
                      className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800/80 text-[11px] text-slate-300"
                    >
                      <span className="font-medium text-slate-200">
                        {src.filename} (sim: {Number(src.similarity).toFixed(2)})
                      </span>
                      <p className="text-slate-400 mt-1 line-clamp-2">{src.content}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

export default App;
