import express from "express";
import cors from "cors";
import multer from "multer";
import crypto from "crypto";
import { pool } from "../db/pool.js";
import { ingestionQueue } from "../workers/queue.js";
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
  res.json({ documents: rows });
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

  await ingestionQueue.add(
    "ingest-doc",
    {
      documentId: doc.id,
      filename: req.file.originalname,
      mimeType: req.file.mimetype,
      fileBase64: req.file.buffer.toString("base64"),
    },
    { attempts: 3, backoff: { type: "exponential", delay: 2000 } }
  );

  res.status(202).json({ deduplicated: false, document: doc });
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
