import { CHUNK_OVERLAP, CHUNK_SIZE } from "./config.ts";
import type { RagDocument } from "./types.ts";

const SEPARATORS = ["\n\n", "\n", " ", ""];

function splitTextRecursive(text: string, chunkSize: number, chunkOverlap: number, sepIndex = 0): string[] {
  if (text.length <= chunkSize) {
    return text.trim() ? [text] : [];
  }

  const sep = SEPARATORS[sepIndex] ?? "";
  const parts = sep === "" ? Array.from(text) : text.split(sep);

  const chunks: string[] = [];
  let current = "";

  const flush = (buf: string) => {
    const trimmed = buf.trim();
    if (trimmed) chunks.push(trimmed);
  };

  for (const part of parts) {
    const candidate = current ? (sep === "" ? current + part : `${current}${sep}${part}`) : part;
    if (candidate.length <= chunkSize) {
      current = candidate;
    } else {
      if (current) {
        flush(current);
        if (chunkOverlap > 0 && current.length > chunkOverlap) {
          current = current.slice(current.length - chunkOverlap);
          const withOverlap = sep === "" ? current + part : `${current}${sep}${part}`;
          if (withOverlap.length <= chunkSize) {
            current = withOverlap;
            continue;
          }
        }
        current = "";
      }

      if (part.length > chunkSize && sepIndex + 1 < SEPARATORS.length) {
        chunks.push(...splitTextRecursive(part, chunkSize, chunkOverlap, sepIndex + 1));
      } else if (part.length > chunkSize) {
        for (let i = 0; i < part.length; i += Math.max(1, chunkSize - chunkOverlap)) {
          flush(part.slice(i, i + chunkSize));
        }
      } else {
        current = part;
      }
    }
  }

  if (current) {
    flush(current);
  }

  return chunks;
}

export function chunkDocuments(
  docs: RagDocument[],
  chunkSize: number = CHUNK_SIZE,
  chunkOverlap: number = CHUNK_OVERLAP
): RagDocument[] {
  const result: RagDocument[] = [];
  for (const d of docs) {
    const pieces = splitTextRecursive(d.pageContent, chunkSize, chunkOverlap);
    for (const piece of pieces) {
      result.push({
        pageContent: piece,
        metadata: { ...d.metadata },
      });
    }
  }
  return result;
}
