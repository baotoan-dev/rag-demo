import { appendFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EmbeddingProvider, EmbeddingRecord } from './embedding.types.js';
import type { BatchEmbeddingProvider } from './providers/ollama-embedding.provider.js';

export interface EmbedApprovedReleaseInput {
  releaseDirectory: string;
  outputDirectory: string;
  provider: EmbeddingProvider;
  model: string;
  modelVersion: string;
}

export interface EmbedStagingChunksInput {
  stagingDirectory: string;
  outputDirectory: string;
  provider: EmbeddingProvider;
  model: string;
  modelVersion: string;
  batchSize?: number;
}

export interface EmbeddingReport {
  schemaVersion: 'rag-embedding-report-v1';
  releaseId: string;
  status: 'embedded';
  provider: string;
  model: string;
  modelVersion: string;
  productionReady: boolean;
  chunksSelected: number;
  chunksEmbedded: number;
  dimensions: number;
  output: 'embeddings.jsonl';
}

interface ReleaseGateManifest {
  releaseId: string;
  releaseStatus: string;
  embeddingAllowed: boolean;
}

interface ApprovedChunk {
  releaseId: string;
  chunkId: string;
  documentId: string;
  text: string;
  sourceUrl: string;
  pageNumber: number;
  language: 'vn' | 'en';
  chunkTextSha256: string;
  approvalStatus: string;
  indexEligible: boolean;
}

export async function embedApprovedRelease(input: EmbedApprovedReleaseInput): Promise<EmbeddingReport> {
  const manifest = JSON.parse(await readFile(join(input.releaseDirectory, 'release-manifest.json'), 'utf8')) as ReleaseGateManifest;
  if (manifest.releaseStatus !== 'ready' || manifest.embeddingAllowed !== true) {
    throw new Error(`Embedding gate: release ${manifest.releaseId} is not ready or embedding is disabled`);
  }
  if (!input.model.trim() || !input.modelVersion.trim()) throw new Error('Embedding model and model version are required');

  const chunks = (await readFile(join(input.releaseDirectory, 'approved', 'approved-chunks.jsonl'), 'utf8'))
    .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as ApprovedChunk);
  const records: EmbeddingRecord[] = [];
  let dimensions = 0;
  const vectors = await embedVectors(input.provider, chunks.map((chunk) => chunk.text), input.model);
  for (const [index, chunk] of chunks.entries()) {
    if (chunk.approvalStatus !== 'approved' || chunk.indexEligible !== true) {
      throw new Error(`Chunk ${chunk.chunkId} is not eligible for embedding`);
    }
    if (chunk.releaseId !== manifest.releaseId) throw new Error(`Chunk ${chunk.chunkId} belongs to a different release`);
    const vector = vectors[index];
    validateVector(vector, chunk.chunkId, dimensions);
    if (dimensions === 0) dimensions = vector.length;
    records.push({
      schemaVersion: 'rag-embedding-v1', releaseId: manifest.releaseId, chunkId: chunk.chunkId, documentId: chunk.documentId,
      text: chunk.text, sourceUrl: chunk.sourceUrl, pageNumber: chunk.pageNumber, language: chunk.language,
      model: input.model, modelVersion: input.modelVersion, provider: input.provider.providerName,
      productionReady: input.provider.productionReady, dimensions, vector, chunkTextSha256: chunk.chunkTextSha256, indexEligible: true,
    });
  }
  const report: EmbeddingReport = {
    schemaVersion: 'rag-embedding-report-v1', releaseId: manifest.releaseId, status: 'embedded', provider: input.provider.providerName,
    model: input.model, modelVersion: input.modelVersion, productionReady: input.provider.productionReady,
    chunksSelected: chunks.length, chunksEmbedded: records.length, dimensions, output: 'embeddings.jsonl',
  };
  await mkdir(input.outputDirectory, { recursive: true });
  await writeFile(join(input.outputDirectory, 'embeddings.jsonl'), records.map((record) => JSON.stringify(record)).join('\n') + (records.length ? '\n' : ''), 'utf8');
  await writeFile(join(input.outputDirectory, 'embedding-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

export async function embedStagingChunks(input: EmbedStagingChunksInput): Promise<EmbeddingReport> {
  const manifest = JSON.parse(await readFile(join(input.stagingDirectory, 'staging-manifest.json'), 'utf8')) as { status: string; productionUseAllowed: boolean; embeddingAllowed: boolean; releaseId: string };
  if (manifest.status !== 'staging-only' || manifest.productionUseAllowed !== false || manifest.embeddingAllowed !== false) throw new Error('Staging embedding requires a non-production staging manifest');
  if (!input.model.trim() || !input.modelVersion.trim()) throw new Error('Embedding model and model version are required');
  const chunks = (await readFile(join(input.stagingDirectory, 'approved', 'approved-chunks.jsonl'), 'utf8'))
    .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as ApprovedChunk);
  for (const chunk of chunks) {
    if (chunk.approvalStatus !== 'approved' || chunk.indexEligible !== true) throw new Error(`Chunk ${chunk.chunkId} is not eligible for staging embedding`);
    if (chunk.releaseId !== manifest.releaseId) throw new Error(`Chunk ${chunk.chunkId} belongs to a different staging release`);
  }
  await mkdir(input.outputDirectory, { recursive: true });
  const partialPath = join(input.outputDirectory, 'embeddings.partial.jsonl');
  const checkpointPath = join(input.outputDirectory, 'embedding-checkpoint.json');
  const existing = await readEmbeddingRecords(partialPath);
  const recordsByChunk = new Map(existing.map((record) => [record.chunkId, record]));
  let dimensions = existing[0]?.dimensions ?? 0;
  const batchSize = input.batchSize ?? 8;
  if (!Number.isInteger(batchSize) || batchSize <= 0) throw new Error('Embedding batch size must be a positive integer');
  for (let offset = 0; offset < chunks.length; offset += batchSize) {
    const pending = chunks.slice(offset, offset + batchSize).filter((chunk) => !recordsByChunk.has(chunk.chunkId));
    if (pending.length > 0) {
      const vectors = await embedVectors(input.provider, pending.map((chunk) => chunk.text), input.model);
      const batchRecords: EmbeddingRecord[] = [];
      for (const [index, chunk] of pending.entries()) {
        const vector = vectors[index];
        validateVector(vector, chunk.chunkId, dimensions);
        if (dimensions === 0) dimensions = vector.length;
        const record: EmbeddingRecord = {
          schemaVersion: 'rag-embedding-v1', releaseId: manifest.releaseId, chunkId: chunk.chunkId, documentId: chunk.documentId,
          text: chunk.text, sourceUrl: chunk.sourceUrl, pageNumber: chunk.pageNumber, language: chunk.language,
          model: input.model, modelVersion: input.modelVersion, provider: input.provider.providerName,
          productionReady: input.provider.productionReady, dimensions, vector, chunkTextSha256: chunk.chunkTextSha256, indexEligible: true,
        };
        batchRecords.push(record);
        recordsByChunk.set(record.chunkId, record);
      }
      await appendFile(partialPath, batchRecords.map((record) => JSON.stringify(record)).join('\n') + '\n', 'utf8');
    }
    await writeFile(checkpointPath, `${JSON.stringify({ schemaVersion: 'rag-embedding-checkpoint-v1', releaseId: manifest.releaseId, chunksTotal: chunks.length, chunksEmbedded: recordsByChunk.size, lastOffset: Math.min(offset + batchSize, chunks.length), partial: 'embeddings.partial.jsonl' }, null, 2)}\n`, 'utf8');
  }
  const records = chunks.map((chunk) => recordsByChunk.get(chunk.chunkId)).filter((record): record is EmbeddingRecord => record !== undefined);
  if (records.length !== chunks.length) throw new Error(`Checkpoint is incomplete: ${records.length}/${chunks.length} vectors`);
  const report: EmbeddingReport = {
    schemaVersion: 'rag-embedding-report-v1', releaseId: manifest.releaseId, status: 'embedded', provider: input.provider.providerName,
    model: input.model, modelVersion: input.modelVersion, productionReady: input.provider.productionReady,
    chunksSelected: chunks.length, chunksEmbedded: records.length, dimensions, output: 'embeddings.jsonl',
  };
  await writeFile(join(input.outputDirectory, 'embeddings.jsonl'), records.map((record) => JSON.stringify(record)).join('\n') + (records.length ? '\n' : ''), 'utf8');
  await writeFile(join(input.outputDirectory, 'embedding-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await rename(partialPath, join(input.outputDirectory, 'embeddings.partial.completed.jsonl')).catch(() => undefined);
  await unlink(checkpointPath).catch(() => undefined);
  return report;
}

async function readEmbeddingRecords(path: string): Promise<EmbeddingRecord[]> {
  try {
    return (await readFile(path, 'utf8')).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as EmbeddingRecord);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function validateVector(vector: number[], chunkId: string, expectedDimensions: number): void {
  if (!Array.isArray(vector) || vector.length === 0 || vector.some((value) => !Number.isFinite(value))) throw new Error(`Provider returned an invalid vector for chunk ${chunkId}`);
  if (expectedDimensions !== 0 && vector.length !== expectedDimensions) throw new Error(`Provider returned inconsistent dimensions for chunk ${chunkId}`);
}

async function embedVectors(provider: EmbeddingProvider, texts: string[], model: string): Promise<number[][]> {
  const batchProvider = provider as Partial<BatchEmbeddingProvider>;
  if (typeof batchProvider.embedBatch === 'function') {
    const vectors = await batchProvider.embedBatch({ texts, model });
    if (vectors.length !== texts.length) throw new Error(`Embedding provider returned ${vectors.length} vectors for ${texts.length} chunks`);
    return vectors;
  }
  const vectors: number[][] = [];
  for (const text of texts) vectors.push(await provider.embed({ text, model }));
  return vectors;
}
