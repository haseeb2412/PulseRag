const CONCEPTS = [
  { term: "RAG", short: "Retrieval-Augmented Generation", description: "First find useful information in your documents, then let an AI write an answer using that information. This helps keep answers connected to your own material." },
  { term: "Redis", short: "The waiting room", description: "Redis temporarily holds background jobs. It lets the API accept a document quickly while a separate worker handles the slower processing." },
  { term: "BullMQ", short: "The queue manager", description: "BullMQ puts jobs into Redis, gives them IDs, retries failures, and lets workers claim work. Redis stores the queue data; BullMQ manages the job rules." },
  { term: "PostgreSQL / Neon", short: "The durable database", description: "PostgreSQL stores document details and text passages. Neon hosts the PostgreSQL database in the cloud." },
  { term: "pgvector", short: "Meaning-based search", description: "An extension for PostgreSQL that stores embeddings and compares them, so a question can find passages with similar meaning." },
  { term: "Embedding", short: "A map of meaning", description: "A list of numbers produced by Gemini for a passage or question. Similar meanings tend to have nearby vectors." },
  { term: "LangGraph", short: "The question workflow", description: "It organizes retrieval, relevance checking, answer generation, and fallback into clear connected steps." },
  { term: "Worker", short: "The background helper", description: "A separate backend process that takes jobs from BullMQ, extracts and chunks document text, asks for embeddings, and stores the results." },
  { term: "SHA-256", short: "A file fingerprint", description: "A stable hash of the file contents. PulseRAG uses it to recognize identical uploads and avoid indexing the same bytes twice." },
  { term: "SSE", short: "A live progress stream", description: "Server-Sent Events let the query API send progress messages to the browser while it works, followed by the final answer." },
];

export function ExplanationPage() {
  return (
    <div className="info-page">
      <div className="info-hero explanation-hero">
        <p className="eyebrow">THE ARCHITECTURE, IN PLAIN WORDS</p>
        <h2>Small parts, each with one clear job.</h2>
        <p>The frontend is the control room. The API coordinates requests. Redis and BullMQ manage background work. The worker prepares documents. Neon stores them. Gemini supplies language understanding.</p>
      </div>

      <section className="architecture-strip" aria-label="System architecture">
        <div><span>01</span><strong>React UI</strong><small>Upload and follow</small></div><b>→</b>
        <div><span>02</span><strong>Express API</strong><small>Accept and coordinate</small></div><b>→</b>
        <div><span>03</span><strong>Redis + BullMQ</strong><small>Hold background jobs</small></div><b>→</b>
        <div><span>04</span><strong>Worker + Gemini</strong><small>Read and understand</small></div><b>→</b>
        <div><span>05</span><strong>Neon + pgvector</strong><small>Store and retrieve</small></div>
      </section>

      <section className="info-section concept-section">
        <div className="section-intro"><p className="eyebrow">THE IMPORTANT IDEAS</p><h3>What these words mean in PulseRAG</h3><p>Tap a card to see its simple meaning and the job it does in this project.</p></div>
        <div className="concept-grid">
          {CONCEPTS.map((concept, index) => (
            <article className="concept-card" key={concept.term}>
              <span className="concept-index">{String(index + 1).padStart(2, "0")}</span>
              <p className="concept-short">{concept.short}</p>
              <h4>{concept.term}</h4>
              <p className="concept-description">{concept.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="info-section stack-section">
        <div className="section-intro"><p className="eyebrow">LIBRARY TOOLKIT</p><h3>What the code libraries contribute</h3></div>
        <div className="library-list">
          <div><strong>React</strong><span>Builds the interactive pages and progress views.</span></div>
          <div><strong>Vite</strong><span>Runs and bundles the frontend during development and release.</span></div>
          <div><strong>Express + Multer</strong><span>Creates the HTTP API and accepts multipart file uploads.</span></div>
          <div><strong>BullMQ + ioredis</strong><span>Schedules and consumes jobs using a Redis connection.</span></div>
          <div><strong>node-postgres + pgvector</strong><span>Queries Neon PostgreSQL and serializes vector values.</span></div>
          <div><strong>LangGraph</strong><span>Connects retrieval, relevance checks, generation, and fallback.</span></div>
          <div><strong>Google GenAI SDK</strong><span>Calls Gemini for embeddings and answer generation.</span></div>
          <div><strong>pdf-parse</strong><span>Extracts readable text from uploaded PDFs.</span></div>
        </div>
      </section>
    </div>
  );
}
