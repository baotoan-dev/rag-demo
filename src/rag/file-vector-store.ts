import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { EmbeddingRecord } from './embedding.types.js';
import type { VectorSearchResult, VectorStore } from './vector-store.port.js';

export class FileVectorStore implements VectorStore {
  constructor(private readonly filePath: string) {}

  async upsert(records: EmbeddingRecord[]): Promise<void> {
    const existing = await this.readRecords();
    const byChunk = new Map(existing.map((record) => [record.chunkId, record]));
    for (const record of records) {
      validateRecord(record);
      byChunk.set(record.chunkId, record);
    }
    const output = [...byChunk.values()].map((record) => JSON.stringify(record)).join('\n');
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, `${output}${output ? '\n' : ''}`, 'utf8');
  }

  async query(vector: number[], options: { limit: number; releaseId?: string }): Promise<VectorSearchResult[]> {
    if (!Number.isInteger(options.limit) || options.limit <= 0) throw new Error('Query limit must be a positive integer');
    if (vector.length === 0 || vector.some((value) => !Number.isFinite(value))) throw new Error('Query vector is invalid');
    const matches = (await this.readRecords())
      .filter((record) => options.releaseId === undefined || record.releaseId === options.releaseId)
      .map((record) => ({ record, score: cosineSimilarity(vector, record.vector) }))
      .sort((left, right) => right.score - left.score)
      .slice(0, options.limit);
    return matches.map(({ record, score }) => ({ chunkId: record.chunkId, documentId: record.documentId, text: record.text, sourceUrl: record.sourceUrl, pageNumber: record.pageNumber, language: record.language, score }));
  }

  private async readRecords(): Promise<EmbeddingRecord[]> {
    try {
      return (await readFile(this.filePath, 'utf8')).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as EmbeddingRecord);
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }
}

function validateRecord(record: EmbeddingRecord): void {
  if (record.indexEligible !== true || record.productionReady !== false) throw new Error(`Local test store accepts only non-production eligible records: ${record.chunkId}`);
  if (record.vector.length !== record.dimensions || record.vector.length === 0 || record.vector.some((value) => !Number.isFinite(value))) throw new Error(`Invalid vector record: ${record.chunkId}`);
}

function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length !== right.length) throw new Error('Query and stored vectors have different dimensions');
  let dot = 0; let leftNorm = 0; let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index]; leftNorm += left[index] ** 2; rightNorm += right[index] ** 2;
  }
  if (leftNorm === 0 || rightNorm === 0) return 0;
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}
