import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { embedApprovedRelease } from '../src/rag/embedding-worker.js';
import { DeterministicTestEmbeddingProvider } from '../src/rag/providers/deterministic-test-embedding.provider.js';
import { FileVectorStore } from '../src/rag/file-vector-store.js';
import { evaluateReleaseQuestions } from '../src/evaluation/evaluation-runner.js';

async function writeRelease(root: string, status: 'ready' | 'blocked', chunk: Record<string, unknown>): Promise<string> {
  const release = join(root, 'release');
  await mkdir(join(release, 'approved'), { recursive: true });
  await writeFile(join(release, 'release-manifest.json'), JSON.stringify({
    schemaVersion: 'rag-release-v1', releaseId: 'release-test', releaseStatus: status,
    embeddingAllowed: status === 'ready', blockers: status === 'ready' ? [] : ['approval-pending'],
  }), 'utf8');
  await writeFile(join(release, 'approved', 'approved-chunks.jsonl'), `${JSON.stringify(chunk)}\n`, 'utf8');
  return release;
}

const approvedChunk = {
  schemaVersion: 'rag-chunk-v1', releaseId: 'release-test', chunkId: 'chunk-1', documentId: 'doc-1',
  chunkIndex: 0, text: 'Doanh thu trong kỳ báo cáo là 100.', language: 'vn', tokenCount: 7,
  pageNumber: 1, sourceUrl: 'https://ir.bluemarq.com/report-1', sourcePageUrls: [],
  reportingPeriodCandidates: ['2025'], versionLabel: 'original', documentSha256: 'doc-hash',
  chunkTextSha256: 'text-hash', qualityStatus: 'approved', privacyStatus: 'clear',
  approvalStatus: 'approved', indexEligible: true,
};

describe('approved embedding pipeline', () => {
  it('refuses to embed a blocked release', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-embedding-blocked-'));
    try {
      const release = await writeRelease(root, 'blocked', approvedChunk);
      await expect(embedApprovedRelease({
        releaseDirectory: release,
        outputDirectory: join(root, 'embeddings'),
        provider: new DeterministicTestEmbeddingProvider(8),
        model: 'deterministic-test',
        modelVersion: 'v1',
      })).rejects.toThrow('Embedding gate');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a chunk that is not approved and index eligible', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-embedding-chunk-'));
    try {
      const release = await writeRelease(root, 'ready', { ...approvedChunk, approvalStatus: 'pending', indexEligible: false });
      await expect(embedApprovedRelease({
        releaseDirectory: release,
        outputDirectory: join(root, 'embeddings'),
        provider: new DeterministicTestEmbeddingProvider(8),
        model: 'deterministic-test',
        modelVersion: 'v1',
      })).rejects.toThrow('not eligible');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('embeds approved chunks with repeatable test vectors and report metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-embedding-run-'));
    try {
      const release = await writeRelease(root, 'ready', approvedChunk);
      const output = join(root, 'embeddings');
      const report = await embedApprovedRelease({
        releaseDirectory: release,
        outputDirectory: output,
        provider: new DeterministicTestEmbeddingProvider(8),
        model: 'deterministic-test',
        modelVersion: 'v1',
      });
      const records = (await readFile(join(output, 'embeddings.jsonl'), 'utf8')).trim().split(/\r?\n/).map((line) => JSON.parse(line) as { vector: number[]; productionReady: boolean });
      expect(report.chunksEmbedded).toBe(1);
      expect(report.productionReady).toBe(false);
      expect(records[0].vector).toHaveLength(8);
      expect(records[0].productionReady).toBe(false);
      await expect(new DeterministicTestEmbeddingProvider(8).embed({ text: approvedChunk.text, model: 'deterministic-test' })).resolves.toEqual(records[0].vector);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('queries the local vector store with provenance', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-vector-store-'));
    try {
      const provider = new DeterministicTestEmbeddingProvider(8);
      const vector = await provider.embed({ text: approvedChunk.text, model: 'deterministic-test' });
      const store = new FileVectorStore(join(root, 'vectors.jsonl'));
      await store.upsert([{ schemaVersion: 'rag-embedding-v1', releaseId: 'release-test', chunkId: 'chunk-1', documentId: 'doc-1', text: approvedChunk.text, sourceUrl: approvedChunk.sourceUrl, pageNumber: 1, language: 'vn', model: 'deterministic-test', modelVersion: 'v1', provider: 'deterministic-test', productionReady: false, dimensions: 8, vector, chunkTextSha256: 'text-hash', indexEligible: true }]);
      const results = await store.query(vector, { limit: 1, releaseId: 'release-test' });
      expect(results[0]).toMatchObject({ chunkId: 'chunk-1', documentId: 'doc-1', sourceUrl: approvedChunk.sourceUrl, pageNumber: 1 });
      expect(results[0].score).toBeCloseTo(1, 6);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('does not produce evaluation metrics without human gold answers', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-evaluation-'));
    try {
      const release = await writeRelease(root, 'ready', approvedChunk);
      await mkdir(join(release, 'evaluation'), { recursive: true });
      await writeFile(join(release, 'evaluation', 'questions.template.jsonl'), `${JSON.stringify({ questionId: 'q-1', question: 'Câu hỏi?', answerability: 'needs-human-gold', goldDocumentIds: [], goldChunkIds: [], expectedAnswer: '' })}\n`, 'utf8');
      const report = await evaluateReleaseQuestions({ releaseDirectory: release, outputDirectory: join(root, 'evaluation') });
      expect(report.status).toBe('not-ready');
      expect(report.retrievalEvaluationStatus).toBe('not-ready');
      expect(report.metrics).toBeUndefined();
      expect(report.reason).toContain('human gold');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
