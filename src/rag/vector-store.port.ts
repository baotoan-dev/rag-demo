import type { EmbeddingRecord } from './embedding.types.js';

export interface VectorSearchResult {
  chunkId: string;
  documentId: string;
  text: string;
  sourceUrl: string;
  pageNumber: number;
  language: 'vn' | 'en';
  score: number;
}

export interface VectorStore {
  upsert(records: EmbeddingRecord[]): Promise<void>;
  query(vector: number[], options: { limit: number; releaseId?: string }): Promise<VectorSearchResult[]>;
}
