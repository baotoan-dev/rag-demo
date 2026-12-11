import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApprovedChunks, createDiagnosticChunks } from '../src/rag/chunker.js';

describe('diagnostic chunker', () => {
  it('chunks only extracted reviewable documents and marks output as non-embeddable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-chunks-'));
    try {
      const input = join(root, 'privacy');
      const output = join(root, 'chunks');
      await mkdir(input, { recursive: true });
      const base = { documentId: 'doc-1', sourceUrl: 'https://ir.bluemarq.com/doc-1', language: 'vn', extractionMethod: 'html', pageCount: 1, pages: [{ pageNumber: 1, text: 'một hai ba bốn năm sáu' }], text: 'một hai ba bốn năm sáu', contentHash: 'hash', originalContentHash: 'hash', normalizedTextHash: 'normalized', warnings: [], sourceType: 'html', languageStatus: 'single', privacyStatus: 'clear', approvalStatus: 'pending-review', qualityStatus: 'ready-for-review', sensitivityFlags: [], redactions: [], duplicateGroupId: 'vn:normalized', reportingPeriodCandidates: ['2024'], versionLabel: 'original-or-unknown', versionStatus: 'candidate', provenanceStatus: 'complete', ragEligible: false };
      const blocked = { ...base, documentId: 'doc-2', status: 'ocr-required', qualityStatus: 'blocked' };
      await writeFile(join(input, 'privacy-reviewed-documents.jsonl'), `${JSON.stringify({ ...base, status: 'extracted' })}\n${JSON.stringify(blocked)}\n`, 'utf8');

      const report = await createDiagnosticChunks({ privacyDirectory: input, outputDirectory: output, maxTokens: 3, overlapTokens: 1 });
      const chunks = (await readFile(join(output, 'diagnostic-chunks.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));

      expect(report.documentsChunked).toBe(1);
      expect(report.documentsBlocked).toBe(1);
      expect(chunks.length).toBe(3);
      expect(chunks.every((chunk) => chunk.notForEmbedding === true && chunk.approvalStatus === 'not-approved')).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects an approved record when a per-document release gate is unresolved', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-approved-chunks-'));
    try {
      const input = join(root, 'approved-corpus.jsonl');
      const output = join(root, 'approved-chunks.jsonl');
      const invalid = {
        documentId: 'doc-1', sourceUrl: 'https://ir.bluemarq.com/doc-1', language: 'vn', status: 'ocr-required',
        qualityStatus: 'ready-for-review', privacyStatus: 'clear', approvalStatus: 'approved', ragEligible: true,
        duplicateOf: 'doc-0', versionStatus: 'needs-review', provenanceStatus: 'incomplete', languageStatus: 'mixed-needs-review',
        versionLabel: 'original-or-unknown', originalContentHash: 'hash', normalizedTextHash: 'normalized',
        reportingPeriodCandidates: [], pages: [{ pageNumber: 1, text: 'một tài liệu' }], text: 'một tài liệu',
      };
      await writeFile(input, `${JSON.stringify(invalid)}\n`, 'utf8');
      await expect(buildApprovedChunks({ approvedCorpusPath: input, outputPath: output, releaseId: 'release-1' })).rejects.toThrow('release gate');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
