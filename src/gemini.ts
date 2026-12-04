import { GoogleGenAI } from "@google/genai";
import { CHAT_MODEL, EMBEDDING_MODEL, requireGeminiKey } from "./config.ts";

let cachedClient: GoogleGenAI | null = null;
let cachedKey = "";

export function getGenAIClient(): GoogleGenAI {
  const apiKey = requireGeminiKey();
  if (!cachedClient || cachedKey !== apiKey) {
    cachedKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedClient;
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("503") || msg.includes("UNAVAILABLE");
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isRetryableError(err)) {
        const delayMs = 800 * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = getGenAIClient();
  const vectors: number[][] = [];
  const batchSize = 35;

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const contents = batch.map((text) => ({
      role: "user",
      parts: [{ text }],
    }));

    const res = await withRetry(() =>
      ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents,
      })
    );

    const embeddings = res.embeddings ?? [];
    for (const emb of embeddings) {
      vectors.push(emb.values ?? []);
    }
  }

  return vectors;
}

export async function generateAnswer(prompt: string): Promise<string> {
  const ai = getGenAIClient();
  const response = await withRetry(() =>
    ai.models.generateContent({
      model: CHAT_MODEL,
      contents: prompt,
    })
  );
  return (response.text ?? "").trim();
}
