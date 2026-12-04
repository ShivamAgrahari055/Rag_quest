export interface DocumentMetadata {
  sourceType: string;
  sourceFile: string;
  citation: string;
  [key: string]: unknown;
}

export interface RagDocument {
  pageContent: string;
  metadata: DocumentMetadata;
}

export interface EvidenceItem {
  source: string;
  detail: string;
}

export interface AskResponse {
  question: string;
  answer: string;
  evidence: EvidenceItem[];
}
