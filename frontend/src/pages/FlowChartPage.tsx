const INGESTION_FLOW = [
  { title: "Choose a file", description: "A person selects a PDF or text file in the React workspace.", owner: "FRONTEND", tags: ["React", "Vite"] },
  { title: "Check its fingerprint", description: "Express hashes the file with SHA-256 and checks whether it is already saved.", owner: "API", tags: ["Express", "SHA-256"] },
  { title: "Create a fingerprint", description: "The API calculates a SHA-256 fingerprint and checks whether this file is already saved.", owner: "API", tags: ["Express", "SHA-256"] },
  { title: "Read and split text", description: "The API reads PDF or text content and splits it into overlapping passages.", owner: "API", tags: ["pdf-parse", "TypeScript"] },
  { title: "Make passages searchable", description: "The API asks Gemini for an embedding for each passage and saves text and vectors in Neon.", owner: "API + AI + DATABASE", tags: ["Gemini", "pgvector", "Neon"] },
  { title: "Save progress", description: "Each step and its percentage are stored in PostgreSQL; the frontend refreshes the document list to display them.", owner: "DATABASE + FRONTEND", tags: ["GET /documents", "PostgreSQL progress"] },
];

const QUERY_FLOW = [
  { title: "Ask a question", description: "The workspace sends the question to the API.", owner: "FRONTEND", tags: ["React", "POST /query/stream"] },
  { title: "Find matching passages", description: "LangGraph asks Gemini to embed the question, then pgvector finds the closest saved passages.", owner: "RETRIEVAL", tags: ["LangGraph", "Gemini", "pgvector"] },
  { title: "Check relevance", description: "The graph checks whether the strongest match is good enough to answer from.", owner: "DECISION", tags: ["Similarity score", "Threshold"] },
  { title: "Write or fall back", description: "Gemini writes an answer from useful passages, or the graph returns a no-context message.", owner: "ANSWER", tags: ["Gemini Flash Lite", "Fallback"] },
  { title: "Show the result", description: "The UI receives live steps, the answer, source passages, and a trace of the graph.", owner: "FRONTEND", tags: ["Server-sent events", "Sources"] },
];



function FlowLane({
  number,
  title,
  subtitle,
  steps,
  accent,
}: {
  number: string;
  title: string;
  subtitle: string;
  steps: typeof INGESTION_FLOW;
  accent?: "mint";
}) {
  return (
    <section className={`flow-lane${accent ? " flow-lane--mint" : ""}`}>
      <div className="flow-lane-heading">
        <span className="flow-lane-number">{number}</span>
        <div><h3>{title}</h3><p>{subtitle}</p></div>
        <span className="flow-lane-label">{accent ? "QUESTION PATH" : "DOCUMENT PATH"}</span>
      </div>
      <ol className="flow-chain">
        {steps.map((step, index) => (
          <li className="flow-node" key={step.title}>
            <span className="flow-node-number">{String(index + 1).padStart(2, "0")}</span>
            <span className="flow-node-owner">{step.owner}</span>
            <h4>{step.title}</h4>
            <p>{step.description}</p>
            <div className="flow-tags">{step.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>
            {index < steps.length - 1 && <span className="flow-arrow" aria-hidden="true">→</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function FlowChartPage() {
  return (
    <div className="info-page flow-page">
      <div className="info-hero flow-hero">
        <span className="hero-spark" aria-hidden="true">*</span>
        <p className="eyebrow">TWO JOURNEYS, ONE KNOWLEDGE BASE</p>
        <h2>Documents go in. Grounded answers come out.</h2>
        <p>Follow the document path to prepare searchable knowledge, then the question path to retrieve the best passages and build an answer.</p>
      </div>
      <FlowLane number="01" title="Prepare a document" subtitle="The API processes the upload directly and saves each progress step in the database." steps={INGESTION_FLOW} />
      <FlowLane number="02" title="Answer a question" subtitle="The graph streams its real steps to the browser while it works." steps={QUERY_FLOW} accent="mint" />
      <div className="flow-footnote"><span className="flow-footnote-icon">i</span><p><strong>Where is the processing state stored?</strong> Neon stores the document, its passages and vectors, and the latest progress step. The API handles the processing during the upload request.</p></div>
    </div>
  );
}
