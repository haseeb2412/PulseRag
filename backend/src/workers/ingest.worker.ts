import { Worker } from "bullmq";
import { PDFParse } from "pdf-parse";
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

async function extractPdfText(buffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: buffer });
  try {
    return (await parser.getText()).text;
  } finally {
    await parser.destroy();
  }
}

export const ingestWorker = new Worker(
  "document-ingestion",
  async (job) => {
    const { documentId, mimeType, fileBase64 } = job.data;
    let activeStage = "queued";
    const reportProgress = async (
      stage: string,
      percent: number,
      message: string,
      details: Record<string, number | string> = {}
    ) => {
      if (stage !== "failed") activeStage = stage;
      await job.updateProgress({
        stage,
        percent,
        message,
        ...details,
        updatedAt: new Date().toISOString(),
      });
    };

    try {
      await pool.query("UPDATE documents SET status = 'processing' WHERE id = $1", [documentId]);
      await reportProgress("extracting", 15, "Opening the file and reading its text");

      const buffer = Buffer.from(fileBase64, "base64");
      const rawText =
        mimeType === "application/pdf" ? await extractPdfText(buffer) : buffer.toString("utf-8");

      await reportProgress("chunking", 30, "Text extracted; splitting it into smaller passages");
      const chunks = chunkText(rawText);
      let chunksStored = 0;

      // A retry may run after a partial insert, so clear its earlier output first.
      await pool.query("DELETE FROM document_chunks WHERE document_id = $1", [documentId]);
      await reportProgress("embedding", 35, `Preparing ${chunks.length} text passages`, {
        completedChunks: 0,
        totalChunks: chunks.length,
      });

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
        chunksStored++;
        const percent = chunks.length === 0 ? 90 : 35 + Math.round(((i + 1) / chunks.length) * 55);
        await reportProgress(
          "embedding",
          percent,
          `Creating and saving passage ${i + 1} of ${chunks.length}`,
          { completedChunks: i + 1, totalChunks: chunks.length, chunksStored }
        );
      }

      await pool.query("UPDATE documents SET status = 'completed' WHERE id = $1", [documentId]);
      await reportProgress("completed", 100, `Ready to search; saved ${chunksStored} passages`, {
        completedChunks: chunks.length,
        totalChunks: chunks.length,
        chunksStored,
      });
      return { documentId, chunksStored };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      try {
        await pool.query("UPDATE documents SET status = 'failed' WHERE id = $1", [documentId]);
        await reportProgress("failed", 100, message, { failedDuring: activeStage });
      } catch {
        // Keep the original processing error as the BullMQ failure reason.
      }
      throw err;
    }
  },
  { connection: redisConnection, concurrency: 2 }
);

ingestWorker.on("ready", () => {
  console.log("PulseRAG ingestion worker ready; listening for document jobs");
});

ingestWorker.on("error", (err) => {
  console.error("PulseRAG ingestion worker error:", err.message);
});

ingestWorker.on("failed", (job, err) => {
  console.error(`Document job ${job?.id ?? "unknown"} failed:`, err.message);
});
