import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildUnreviewedHandoff } from '../src/release/unreviewed-handoff.js';

describe('unreviewed chatbot handoff', () => {
  it('writes complete JSONL handoff while explicitly disabling production use', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-unreviewed-handoff-'));
    try {
      const privacy = join(root, 'privacy'); const diagnostic = join(root, 'diagnostic'); const output = join(root, 'handoff');
      await Promise.all([mkdir(privacy), mkdir(diagnostic)]);
      await writeFile(join(privacy, 'privacy-reviewed-documents.jsonl'), '{"documentId":"doc-1"}\n', 'utf8');
      await writeFile(join(privacy, 'privacy-audit.jsonl'), '{"documentId":"doc-1","flags":[]}\n', 'utf8');
      await writeFile(join(privacy, 'privacy-report.json'), JSON.stringify({ documentsSelected: 1, blocked: 0, needsReview: 0, duplicateDocuments: 0, versionNeedsReview: 0 }), 'utf8');
      await writeFile(join(diagnostic, 'diagnostic-chunks.jsonl'), '{"chunkId":"chunk-1","notForEmbedding":true}\n', 'utf8');
      await writeFile(join(diagnostic, 'chunk-report.json'), JSON.stringify({ chunksCreated: 1, documentsBlocked: 0, notForEmbedding: true }), 'utf8');
      const manifest = await buildUnreviewedHandoff({ privacyDirectory: privacy, diagnosticDirectory: diagnostic, outputDirectory: output });
      expect(manifest.status).toBe('unreviewed');
      expect(manifest.productionUseAllowed).toBe(false);
      expect(manifest.documents).toBe(1);
      expect(manifest.chunks).toBe(1);
      expect((await readFile(join(output, 'unreviewed-chunks.jsonl'), 'utf8'))).toContain('chunk-1');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
