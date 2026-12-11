import { CanvasFactory } from "pdf-parse/worker";
import { PDFParse } from "pdf-parse";
import { GoogleGenAI } from "@google/genai";
import pgvector from "pgvector/pg";
import { pool } from "../db/pool.js";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export interface IngestionProgress {
  stage: string;
  percent: number;
  message: string;
  completedChunks?: number;
  totalChunks?: number;
  chunksStored?: number;
  failedDuring?: string;
  updatedAt: string;
}

function chunkText(text: string, chunkSize = 800, overlap = 150): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  const chunks: string[] = [];
  for (let i = 0; i < clean.length; i += chunkSize - overlap) {
    chunks.push(clean.slice(i, i + chunkSize));
  }
  return chunks.filter((chunk) => chunk.length > 30);
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: buffer, CanvasFactory });
  try {
    return (await parser.getText()).text;
  } finally {
    await parser.destroy();
  }
}

async function saveProgress(documentId: number, progress: IngestionProgress, status = "processing") {
  await pool.query("UPDATE documents SET status = $2, progress = $3::jsonb WHERE id = $1", [
    documentId,
    status,
    JSON.stringify(progress),
  ]);
}

export async function ingestDocument(documentId: number, buffer: Buffer, mimeType: string) {
  let activeStage = "fingerprint";
  const report = async (
    stage: string,
    percent: number,
    message: string,
    details: Partial<IngestionProgress> = {},
    status = "processing"
  ) => {
    if (stage !== "failed") activeStage = stage;
    const progress: IngestionProgress = {
      stage,
      percent,
      message,
      ...details,
      updatedAt: new Date().toISOString(),
    };
    await saveProgress(documentId, progress, status);
  };

  try {
    await report("extracting", 15, "Opening the file and reading its text");
    const rawText = mimeType === "application/pdf"
      ? await extractPdfText(buffer)
      : buffer.toString("utf-8");

    await report("chunking", 30, "Text extracted; splitting it into smaller passages");
    const chunks = chunkText(rawText);
    let chunksStored = 0;
    await pool.query("DELETE FROM document_chunks WHERE document_id = $1", [documentId]);
    await report("embedding", 35, `Preparing ${chunks.length} text passages`, {
      completedChunks: 0,
      totalChunks: chunks.length,
      chunksStored: 0,
    });

    for (let i = 0; i < chunks.length; i++) {
      const embedRes = await ai.models.embedContent({
        model: "gemini-embedding-001",
        contents: chunks[i],
        config: { outputDimensionality: 768 },
      });
      const vector = embedRes.embeddings?.[0]?.values;
      if (!vector) throw new Error(`Gemini returned no embedding for passage ${i + 1}`);

      await pool.query(
        "INSERT INTO document_chunks (document_id, chunk_index, content, embedding) VALUES ($1, $2, $3, $4)",
        [documentId, i, chunks[i], pgvector.toSql(vector)]
      );
      chunksStored++;
      const percent = chunks.length === 0 ? 90 : 35 + Math.round(((i + 1) / chunks.length) * 55);
      await report(
        "embedding",
        percent,
        `Creating and saving passage ${i + 1} of ${chunks.length}`,
        { completedChunks: i + 1, totalChunks: chunks.length, chunksStored }
      );
    }

    await report("completed", 100, `Ready to search; saved ${chunksStored} passages`, {
      completedChunks: chunks.length,
      totalChunks: chunks.length,
      chunksStored,
    }, "completed");
    return { chunksStored };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      await report("failed", 100, message, { failedDuring: activeStage }, "failed");
    } catch {
      // Preserve the original processing error if saving failure progress also fails.
    }
    throw error;
  }
}
