import { embedTexts } from "./gemini.ts";
import type { RagDocument } from "./types.ts";

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export async function inMemoryVectorSearch(
  chunks: RagDocument[],
  question: string,
  k: number
): Promise<RagDocument[]> {
  if (chunks.length === 0) return [];

  const allVectors = await embedTexts([question, ...chunks.map((c) => c.pageContent)]);
  const queryVec = allVectors[0] ?? [];
  const docVecs = allVectors.slice(1);

  const scored = chunks.map((doc, idx) => ({
    doc,
    score: cosineSimilarity(queryVec, docVecs[idx] ?? []),
  }));

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k).map((item) => item.doc);
}
