import express from "express";
import cors from "cors";
import multer from "multer";
import crypto from "crypto";
import { pool } from "../db/pool.js";
import { ingestDocument } from "../services/ingest.js";
import { runRagGraph } from "../rag/graph.js";

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

app.use(cors());
app.use(express.json());

app.get("/", (_req, res) => {
  res.json({ status: "ok", service: "pulserag-api" });
});

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", service: "pulserag-api" });
  } catch (err) {
    res.status(500).json({ status: "error", error: String(err) });
  }
});

app.get("/documents", async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT d.id, d.filename, d.sha256_hash, d.status, d.progress, d.created_at,
            COUNT(c.id)::int AS chunk_count
     FROM documents d
     LEFT JOIN document_chunks c ON c.document_id = d.id
     GROUP BY d.id
     ORDER BY d.created_at DESC`
  );
  const documents = rows.map((doc) => ({
    ...doc,
    progress: doc.progress ?? {
      stage: doc.status,
      percent: doc.status === "completed" || doc.status === "failed" ? 100 : 0,
      message: doc.status === "completed"
        ? "Document is ready to search"
        : doc.status === "failed"
          ? "Document processing failed"
          : "Processing document",
    },
  }));
  res.set("Cache-Control", "no-store").json({ documents });
});

app.post("/documents", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  const sha256 = crypto.createHash("sha256").update(req.file.buffer).digest("hex");
  const initialProgress = {
    stage: "fingerprint",
    percent: 5,
    message: "Fingerprint created; preparing document processing",
    updatedAt: new Date().toISOString(),
  };

  // Idempotency check: skip duplicate files
  const existing = await pool.query("SELECT * FROM documents WHERE sha256_hash = $1", [sha256]);
  let doc;
  if (existing.rows.length > 0) {
    doc = existing.rows[0];
    if (doc.status === "completed") {
      return res.status(200).json({
        deduplicated: true,
        message: "Identical document already indexed (SHA-256 match)",
        document: doc,
      });
    }
    const lastProgressAt = Date.parse(doc.progress?.updatedAt ?? "");
    const processingIsStale = !Number.isFinite(lastProgressAt) || Date.now() - lastProgressAt > 5 * 60 * 1000;
    if (doc.status === "processing" && !processingIsStale) {
      return res.status(409).json({ error: "This document is already being processed", documentId: doc.id });
    }
    await pool.query(
      "UPDATE documents SET filename = $2, status = 'processing', progress = $3::jsonb WHERE id = $1",
      [doc.id, req.file.originalname, JSON.stringify(initialProgress)]
    );
  } else {
    const inserted = await pool.query(
      `INSERT INTO documents (sha256_hash, filename, status, progress)
       VALUES ($1, $2, 'processing', $3::jsonb) RETURNING *`,
      [sha256, req.file.originalname, JSON.stringify(initialProgress)]
    );
    doc = inserted.rows[0];
  }

  try {
    const result = await ingestDocument(Number(doc.id), req.file.buffer, req.file.mimetype);
    const { rows } = await pool.query(
      "SELECT id, filename, sha256_hash, status, progress, created_at FROM documents WHERE id = $1",
      [doc.id]
    );
    return res.status(201).json({ deduplicated: false, document: rows[0], ...result });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : String(err),
      documentId: doc.id,
    });
  }
});

app.post("/query/stream", async (req, res) => {
  const { question } = req.body;
  if (!question || typeof question !== "string") {
    return res.status(400).json({ error: "Question is required" });
  }

  res.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  const send = (event: Record<string, unknown>) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  send({ type: "progress", stage: "received", message: "Question received" });
  try {
    const result = await runRagGraph(question, (event) => send({ type: "progress", ...event }));
    send({ type: "complete", ...result });
  } catch (err) {
    send({ type: "error", message: err instanceof Error ? err.message : String(err) });
  } finally {
    res.end();
  }
});

app.post("/query", async (req, res) => {
  const { question } = req.body;
  if (!question || typeof question !== "string") {
    return res.status(400).json({ error: "Question is required" });
  }

  try {
    const result = await runRagGraph(question);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("PulseRAG API request failed:", err);
  const error = err instanceof Error ? err : new Error(String(err));
  const status = (error as Error & { status?: number }).status;
  res.status(status && status >= 400 && status < 600 ? status : 500).json({ error: error.message });
});

export default app;


