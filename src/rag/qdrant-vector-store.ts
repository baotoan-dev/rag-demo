import type { EmbeddingRecord } from './embedding.types.js';
import type { VectorSearchResult, VectorStore } from './vector-store.port.js';

interface QdrantPoint {
  id: string | number;
  score?: number;
  payload?: Record<string, unknown>;
}

/** Local Qdrant adapter. It intentionally accepts only staging/non-production vectors. */
export class QdrantVectorStore implements VectorStore {
  constructor(
    private readonly options: { baseUrl?: string; collection: string; batchSize?: number } ,
  ) {}

  async upsert(records: EmbeddingRecord[]): Promise<void> {
    if (records.length === 0) throw new Error('Cannot upsert an empty Qdrant batch');
    for (const record of records) validateRecord(record);
    const dimensions = records[0].dimensions;
    if (records.some((record) => record.dimensions !== dimensions)) throw new Error('Qdrant records have inconsistent dimensions');
    await this.createCollection(dimensions);
    const batchSize = this.options.batchSize ?? 64;
    for (let offset = 0; offset < records.length; offset += batchSize) {
      const points = records.slice(offset, offset + batchSize).map((record) => ({
        id: chunkIdToUuid(record.chunkId),
        vector: record.vector,
        payload: {
          chunkId: record.chunkId, documentId: record.documentId, text: record.text,
          sourceUrl: record.sourceUrl, pageNumber: record.pageNumber, language: record.language,
          releaseId: record.releaseId, model: record.model, provider: record.provider,
        },
      }));
      await this.request(`/collections/${encodeURIComponent(this.options.collection)}/points?wait=true`, {
        method: 'PUT', body: JSON.stringify({ points }),
      });
    }
  }

  async query(vector: number[], options: { limit: number; releaseId?: string }): Promise<VectorSearchResult[]> {
    if (vector.length === 0 || vector.some((value) => !Number.isFinite(value))) throw new Error('Query vector is invalid');
    if (!Number.isInteger(options.limit) || options.limit <= 0) throw new Error('Query limit must be a positive integer');
    const body: Record<string, unknown> = { query: vector, limit: options.limit, with_payload: true };
    if (options.releaseId) body.filter = { must: [{ key: 'releaseId', match: { value: options.releaseId } }] };
    let response = await this.request(`/collections/${encodeURIComponent(this.options.collection)}/points/query`, { method: 'POST', body: JSON.stringify(body) });
    let parsed = response as { result?: { points?: QdrantPoint[] } | QdrantPoint[] };
    let points = Array.isArray(parsed.result) ? parsed.result : parsed.result?.points ?? [];
    if (points.length === 0 && Array.isArray(parsed.result) === false) points = [];
    return points.map((point) => mapResult(point));
  }

  private async createCollection(dimensions: number): Promise<void> {
    const response = await fetch(`${this.baseUrl()}/collections/${encodeURIComponent(this.options.collection)}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ vectors: { size: dimensions, distance: 'Cosine' } }),
    });
    if (!response.ok && response.status !== 409) throw new Error(`Qdrant collection creation failed: HTTP ${response.status} ${await response.text()}`);
  }

  private async request(path: string, init: RequestInit): Promise<any> {
    const response = await fetch(`${this.baseUrl()}${path}`, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(`Qdrant request failed: HTTP ${response.status} ${await response.text()}`);
    return response.json();
  }

  private baseUrl(): string { return (this.options.baseUrl ?? 'http://127.0.0.1:6333').replace(/\/$/u, ''); }
}

function validateRecord(record: EmbeddingRecord): void {
  if (record.indexEligible !== true || record.productionReady !== false) throw new Error(`Local Qdrant accepts only staging vectors: ${record.chunkId}`);
  if (record.vector.length !== record.dimensions || record.vector.length === 0 || record.vector.some((value) => !Number.isFinite(value))) throw new Error(`Invalid vector record: ${record.chunkId}`);
}

function chunkIdToUuid(chunkId: string): string {
  const hex = chunkId.replace(/[^0-9a-f]/giu, '').padEnd(32, '0').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function mapResult(point: QdrantPoint): VectorSearchResult {
  const payload = point.payload ?? {};
  return {
    chunkId: String(payload.chunkId ?? point.id), documentId: String(payload.documentId ?? ''), text: String(payload.text ?? ''),
    sourceUrl: String(payload.sourceUrl ?? ''), pageNumber: Number(payload.pageNumber ?? 0), language: payload.language === 'en' ? 'en' : 'vn', score: Number(point.score ?? 0),
  };
}
