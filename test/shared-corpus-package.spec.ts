import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSharedCorpusPackage } from '../src/release/shared-corpus-package.js';

describe('shared corpus package', () => {
  it('separates source, processed, RAG and fine-tune outputs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-shared-corpus-'));
    try {
      const source = join(root, 'source'); const processed = join(root, 'processed'); const rag = join(root, 'rag'); const output = join(root, 'shared');
      await Promise.all([mkdir(source), mkdir(processed), mkdir(rag)]);
      await writeFile(join(source, 'pages.jsonl'), '{"url":"https://ir.bluemarq.com/a"}\n', 'utf8');
      await writeFile(join(source, 'asset-manifest.jsonl'), '{"assetUrl":"https://ir.bluemarq.com/a.pdf"}\n', 'utf8');
      await writeFile(join(processed, 'privacy-reviewed-documents.jsonl'), '{"documentId":"doc-1"}\n', 'utf8');
      await writeFile(join(processed, 'privacy-audit.jsonl'), '{"documentId":"doc-1"}\n', 'utf8');
      await writeFile(join(rag, 'unreviewed-chunks.jsonl'), '{"chunkId":"chunk-1"}\n', 'utf8');
      const manifest = await buildSharedCorpusPackage({ sourceDirectory: source, processedDirectory: processed, ragDirectory: rag, outputDirectory: output });
      expect(manifest.status).toBe('rag-ready-candidate');
      expect(manifest.sourcePages).toBe(1);
      expect(manifest.ragChunks).toBe(1);
      expect(manifest.finetuneQa).toBe(0);
      expect(await readFile(join(output, 'rag', 'chunks.jsonl'), 'utf8')).toContain('chunk-1');
      expect(await readFile(join(output, 'finetune', 'qa.template.jsonl'), 'utf8')).toContain('not-ready');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
