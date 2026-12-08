import express from "express";
import cors from "cors";
import multer from "multer";
import crypto from "crypto";
import { pool } from "../db/pool.js";
import { ingestionQueue, redisConnection } from "../workers/queue.js";
import { runRagGraph } from "../rag/graph.js";

const app = express();
const PORT = Number(process.env.PORT || 4000);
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
    `SELECT d.id, d.filename, d.sha256_hash, d.status, d.created_at,
            COUNT(c.id)::int AS chunk_count
     FROM documents d
     LEFT JOIN document_chunks c ON c.document_id = d.id
     GROUP BY d.id
     ORDER BY d.created_at DESC`
  );
  const [waitingJobs, activeJobs] =
    redisConnection.status === "ready"
      ? await Promise.all([
          ingestionQueue.getJobs(["waiting"], 0, -1).catch(() => []),
          ingestionQueue.getJobs(["active"], 0, -1).catch(() => []),
        ])
      : [[], []];
  const liveJobs = [...waitingJobs, ...activeJobs];
  const queuePositions = new Map(waitingJobs.map((job, index) => [String(job.id), index + 1]));
  const documents = await Promise.all(
    rows.map(async (doc) => {
      const queueJobId = `document-${doc.id}`;
      // Match by document ID as well to support jobs queued before custom job IDs were added.
      const job = liveJobs.find((candidate) => String(candidate.id) === queueJobId)
        ?? liveJobs.find((candidate) => String(candidate.data?.documentId) === String(doc.id));
      const storedProgress = job?.progress;
      const progress =
        storedProgress && typeof storedProgress === "object"
          ? storedProgress
          : {
              stage: doc.status,
              percent: doc.status === "completed" ? 100 : doc.status === "failed" ? 100 : 0,
              message:
                doc.status === "completed"
                  ? "Document is ready to search"
                  : doc.status === "failed"
                    ? "Document processing failed"
                    : "Waiting for the ingestion worker",
            };

      return {
        ...doc,
        progress,
        queueJobId: job?.id ?? null,
        queuePosition: job ? queuePositions.get(String(job.id)) ?? null : null,
      };
    })
  );
  res.json({ documents });
});

app.post("/documents", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  const sha256 = crypto.createHash("sha256").update(req.file.buffer).digest("hex");

  // Idempotency check: skip duplicate files
  const existing = await pool.query("SELECT * FROM documents WHERE sha256_hash = $1", [sha256]);
  if (existing.rows.length > 0) {
    return res.status(200).json({
      deduplicated: true,
      message: "Identical document already indexed (SHA-256 match)",
      document: existing.rows[0],
    });
  }

  const inserted = await pool.query(
    "INSERT INTO documents (sha256_hash, filename, status) VALUES ($1, $2, 'queued') RETURNING *",
    [sha256, req.file.originalname]
  );
  const doc = inserted.rows[0];

  const queueJobId = `document-${doc.id}`;
  let job;
  try {
    job = await ingestionQueue.add(
      "ingest-doc",
      {
        documentId: doc.id,
        filename: req.file.originalname,
        mimeType: req.file.mimetype,
        fileBase64: req.file.buffer.toString("base64"),
      },
      {
        jobId: queueJobId,
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
      }
    );
  } catch (err) {
    await pool.query("UPDATE documents SET status = 'failed' WHERE id = $1", [doc.id]);
    return res.status(503).json({ error: `Could not queue document: ${String(err)}` });
  }

  res.status(202).json({ deduplicated: false, document: doc, queueJobId: job.id });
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

app.listen(PORT, () => {
  console.log(`PulseRAG API running on http://localhost:${PORT}`);
});


