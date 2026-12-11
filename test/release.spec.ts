import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildReleasePackage } from '../src/release/release-package.js';

describe('release package', () => {
  it('creates a hashed blocked release when approval is incomplete', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-release-'));
    try {
      const approval = join(root, 'approval');
      const privacy = join(root, 'privacy');
      const diagnostic = join(root, 'diagnostic');
      const output = join(root, 'release');
      await Promise.all([mkdir(approval), mkdir(privacy), mkdir(diagnostic)]);
      await writeFile(join(approval, 'approval-report.json'), JSON.stringify({ documentsSelected: 1, approved: 0, pending: 1, rejected: 0, blocked: 0 }), 'utf8');
      await writeFile(join(privacy, 'privacy-report.json'), JSON.stringify({ needsReview: 1, duplicateDocuments: 0, versionNeedsReview: 0 }), 'utf8');
      await mkdir(join(root, 'staging-extracted'));
      await writeFile(join(root, 'staging-extracted', 'extraction-report.json'), JSON.stringify({ missingAssets: 0, ocrRequired: 0, failed: 0 }), 'utf8');
      await writeFile(join(diagnostic, 'chunk-report.json'), JSON.stringify({ chunksCreated: 1, notForEmbedding: true }), 'utf8');
      await writeFile(join(privacy, 'privacy-reviewed-documents.jsonl'), '{"documentId":"1"}\n', 'utf8');
      await writeFile(join(diagnostic, 'diagnostic-chunks.jsonl'), `${JSON.stringify({ chunkId: 'chunk-1', documentId: '1', sourceUrl: 'https://ir.bluemarq.com/doc-1', language: 'vn', pageNumber: 1, contentHash: 'hash', normalizedTextHash: 'normalized', text: 'diagnostic', approvalStatus: 'not-approved' })}\n`, 'utf8');

      const manifest = await buildReleasePackage({ approvalDirectory: approval, privacyDirectory: privacy, diagnosticDirectory: diagnostic, outputDirectory: output });
      const saved = JSON.parse(await readFile(join(output, 'release-manifest.json'), 'utf8'));
      expect(manifest.releaseStatus).toBe('blocked');
      expect(manifest.embeddingAllowed).toBe(false);
      expect(manifest.blockers).toEqual(expect.arrayContaining(['approval-pending', 'no-approved-corpus', 'privacy-review-required']));
      expect(saved.artifacts.every((artifact: { sha256: string; bytes: number }) => artifact.sha256.length === 64 && artifact.bytes > 0)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
