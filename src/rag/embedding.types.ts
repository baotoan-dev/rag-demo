export interface EmbeddingProvider {
  readonly providerName: string;
  readonly productionReady: boolean;
  embed(input: { text: string; model: string }): Promise<number[]>;
}

export interface EmbeddingRecord {
  schemaVersion: 'rag-embedding-v1';
  releaseId: string;
  chunkId: string;
  documentId: string;
  text: string;
  sourceUrl: string;
  pageNumber: number;
  language: 'vn' | 'en';
  model: string;
  modelVersion: string;
  provider: string;
  productionReady: boolean;
  dimensions: number;
  vector: number[];
  chunkTextSha256: string;
  indexEligible: true;
}
