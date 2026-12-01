import { Worker } from "bullmq";
import pdf from "pdf-parse";
import { GoogleGenAI } from "@google/genai";
import pgvector from "pgvector/pg";
import { pool } from "../db/pool.js";
import { redisConnection } from "./queue.js";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

function chunkText(text: string, chunkSize = 800, overlap = 150): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  const chunks: string[] = [];
  for (let i = 0; i < clean.length; i += chunkSize - overlap) {
    chunks.push(clean.slice(i, i + chunkSize));
  }
  return chunks.filter((c) => c.length > 30);
}

export const ingestWorker = new Worker(
  "document-ingestion",
  async (job) => {
    const { documentId, mimeType, fileBase64 } = job.data;
    await pool.query("UPDATE documents SET status = 'processing' WHERE id = $1", [documentId]);

    try {
      const buffer = Buffer.from(fileBase64, "base64");
      const rawText =
        mimeType === "application/pdf" ? (await pdf(buffer)).text : buffer.toString("utf-8");

      const chunks = chunkText(rawText);

      for (let i = 0; i < chunks.length; i++) {
        const embedRes = await ai.models.embedContent({
          model: "gemini-embedding-001",
          contents: chunks[i],
          config: { outputDimensionality: 768 },
        });

        const vector = embedRes.embeddings?.[0]?.values;
        if (!vector) continue;

        await pool.query(
          "INSERT INTO document_chunks (document_id, chunk_index, content, embedding) VALUES ($1, $2, $3, $4)",
          [documentId, i, chunks[i], pgvector.toSql(vector)]
        );
      }

      await pool.query("UPDATE documents SET status = 'completed' WHERE id = $1", [documentId]);
      return { documentId, chunksStored: chunks.length };
    } catch (err) {
      await pool.query("UPDATE documents SET status = 'failed' WHERE id = $1", [documentId]);
      throw err;
    }
  },
  { connection: redisConnection, concurrency: 2 }
);