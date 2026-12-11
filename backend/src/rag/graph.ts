import { StateGraph, Annotation, START, END } from "@langchain/langgraph";
import { GoogleGenAI } from "@google/genai";
import pgvector from "pgvector/pg";
import { pool } from "../db/pool.js";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export interface QueryProgressEvent {
  stage: string;
  message: string;
  [key: string]: unknown;
}

type ProgressReporter = (event: QueryProgressEvent) => void;

const RagState = Annotation.Root({
  question: Annotation<string>(),
  chunks: Annotation<{ id: number; filename: string; content: string; similarity: number }[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  isRelevant: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),
  answer: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => "",
  }),
  trace: Annotation<string[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
});

async function retrieveNode(state: typeof RagState.State, report: ProgressReporter) {
  report({ stage: "question_embedding", message: "Turning your question into a searchable signal" });
  const embedRes = await ai.models.embedContent({
    model: "gemini-embedding-001",
    contents: state.question,
    config: { outputDimensionality: 768 },
  });
  const queryVec = embedRes.embeddings?.[0]?.values;
  if (!queryVec) {
    report({ stage: "retrieval_complete", message: "No searchable question signal was returned", chunkCount: 0 });
    return { chunks: [], trace: ["retrieve (0 chunks)"] };
  }

  const { rows } = await pool.query(
    `SELECT c.id, d.filename, c.content,
            1 - (c.embedding <=> $1) AS similarity
     FROM document_chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE d.status = 'completed'
     ORDER BY c.embedding <=> $1
     LIMIT 4`,
    [pgvector.toSql(queryVec)]
  );

  report({
    stage: "retrieval_complete",
    message: `Found ${rows.length} closest document passage${rows.length === 1 ? "" : "s"}`,
    chunkCount: rows.length,
  });
  return {
    chunks: rows,
    trace: [`retrieve (${rows.length} chunks)`],
  };
}

async function gradeNode(state: typeof RagState.State, report: ProgressReporter) {
  const bestScore = state.chunks[0]?.similarity ?? 0;
  const relevant = state.chunks.length > 0 && bestScore >= 0.45;
  report({
    stage: "relevance_checked",
    message: relevant ? "The passages look relevant; preparing an answer" : "No passage was relevant enough",
    similarity: Number(bestScore.toFixed(2)),
    relevant,
  });
  return {
    isRelevant: relevant,
    trace: [`grade_relevance (topScore=${bestScore.toFixed(2)}, pass=${relevant})`],
  };
}

async function generateNode(state: typeof RagState.State, report: ProgressReporter) {
  report({ stage: "answer_generation", message: "Writing an answer from the retrieved passages" });
  const context = state.chunks
    .map((c, idx) => `[Source ${idx + 1}: ${c.filename}]\n${c.content}`)
    .join("\n\n");

  const res = await ai.models.generateContent({
    model: "gemini-3.5-flash-lite",
    contents: `Answer strictly using the provided context. Cite sources as [Source N].\n\nContext:\n${context}\n\nQuestion: ${state.question}`,
  });

  report({ stage: "answer_ready", message: "Answer generated with document context" });
  return {
    answer: res.text || "No response generated.",
    trace: ["generate_answer"],
  };
}

async function fallbackNode(report: ProgressReporter) {
  report({ stage: "fallback", message: "Returning a no-context answer" });
  return {
    answer: "I couldn't find relevant information in your indexed documents to answer that accurately.",
    trace: ["fallback_no_context"],
  };
}

function createWorkflow(report: ProgressReporter) {
  return new StateGraph(RagState)
    .addNode("retrieve", (state) => retrieveNode(state, report))
    .addNode("grade", (state) => gradeNode(state, report))
    .addNode("generate", (state) => generateNode(state, report))
    .addNode("fallback", () => fallbackNode(report))
    .addEdge(START, "retrieve")
    .addEdge("retrieve", "grade")
    .addConditionalEdges("grade", (state) => (state.isRelevant ? "generate" : "fallback"))
    .addEdge("generate", END)
    .addEdge("fallback", END)
    .compile();
}

export async function runRagGraph(question: string, report: ProgressReporter = () => {}) {
  const workflow = createWorkflow(report);
  const finalState = await workflow.invoke({ question });
  return {
    answer: finalState.answer,
    sources: finalState.chunks,
    trace: finalState.trace,
  };
}
