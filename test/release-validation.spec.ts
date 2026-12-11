import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildReleasePackage, validateReleasePackage } from '../src/release/release-package.js';

describe('release validation', () => {
  it('detects an artifact changed after the manifest was written', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-release-validate-'));
    try {
      const approval = join(root, 'approval');
      const privacy = join(root, 'privacy');
      const diagnostic = join(root, 'diagnostic');
      const output = join(root, 'release');
      await Promise.all([mkdir(approval), mkdir(privacy), mkdir(diagnostic), mkdir(join(root, 'staging-extracted'))]);
      await writeFile(join(approval, 'approval-report.json'), JSON.stringify({ documentsSelected: 1, approved: 0, pending: 1, rejected: 0, blocked: 0 }), 'utf8');
      await writeFile(join(privacy, 'privacy-report.json'), JSON.stringify({ needsReview: 0, duplicateDocuments: 0, versionNeedsReview: 0 }), 'utf8');
      await writeFile(join(root, 'staging-extracted', 'extraction-report.json'), JSON.stringify({ missingAssets: 0, ocrRequired: 0, failed: 0 }), 'utf8');
      await writeFile(join(diagnostic, 'chunk-report.json'), JSON.stringify({ chunksCreated: 0, notForEmbedding: true }), 'utf8');
      await writeFile(join(privacy, 'privacy-reviewed-documents.jsonl'), 'original\n', 'utf8');
      await writeFile(join(diagnostic, 'diagnostic-chunks.jsonl'), `${JSON.stringify({ chunkId: 'chunk-1', documentId: '1', sourceUrl: 'https://ir.bluemarq.com/doc-1', language: 'vn', pageNumber: 1, contentHash: 'hash', normalizedTextHash: 'normalized', text: 'diagnostic', approvalStatus: 'not-approved' })}\n`, 'utf8');
      const manifest = await buildReleasePackage({ approvalDirectory: approval, privacyDirectory: privacy, diagnosticDirectory: diagnostic, outputDirectory: output });
      const candidate = join(output, 'candidate', 'privacy-reviewed-documents.jsonl');
      await writeFile(candidate, 'changed\n', 'utf8');

      const result = await validateReleasePackage(output);
      const strictResult = await validateReleasePackage(output, { requireReady: true });
      expect(manifest.releaseStatus).toBe('blocked');
      expect(result.valid).toBe(false);
      expect(result.issues).toContain('artifact-integrity:candidate/privacy-reviewed-documents.jsonl');
      expect(strictResult.issues).toContain('release-not-ready');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects checksum entries that are not an exact artifact set', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-release-checksums-'));
    try {
      const approval = join(root, 'approval'); const privacy = join(root, 'privacy'); const diagnostic = join(root, 'diagnostic'); const output = join(root, 'release');
      await Promise.all([mkdir(approval), mkdir(privacy), mkdir(diagnostic), mkdir(join(root, 'staging-extracted'))]);
      await writeFile(join(approval, 'approval-report.json'), JSON.stringify({ documentsSelected: 0, approved: 0, pending: 0, rejected: 0, blocked: 0 }), 'utf8');
      await writeFile(join(privacy, 'privacy-report.json'), JSON.stringify({ needsReview: 0, duplicateDocuments: 0, versionNeedsReview: 0 }), 'utf8');
      await writeFile(join(root, 'staging-extracted', 'extraction-report.json'), JSON.stringify({ missingAssets: 0, ocrRequired: 0, failed: 0 }), 'utf8');
      await writeFile(join(diagnostic, 'chunk-report.json'), JSON.stringify({ chunksCreated: 0, notForEmbedding: true }), 'utf8');
      await writeFile(join(privacy, 'privacy-reviewed-documents.jsonl'), '', 'utf8');
      await writeFile(join(diagnostic, 'diagnostic-chunks.jsonl'), '', 'utf8');
      await buildReleasePackage({ approvalDirectory: approval, privacyDirectory: privacy, diagnosticDirectory: diagnostic, outputDirectory: output });
      await writeFile(join(output, 'checksums.sha256'), `${await readFile(join(output, 'checksums.sha256'), 'utf8')}\n${'a'.repeat(64)}  extra.txt\n`, 'utf8');
      const result = await validateReleasePackage(output);
      expect(result.valid).toBe(false);
      expect(result.issues).toContain('checksum-extra:extra.txt');
      expect(result.issues).toContain('checksums-artifact-set-mismatch');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
