import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { curateDirectory } from '../src/curation/curation-cli.js';

describe('curateDirectory', () => {
  it('reads crawl JSONL and writes reviewable corpus manifests', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-curation-'));
    const output = join(root, 'corpus');
    try {
      await writeFile(join(root, 'pages.jsonl'), `${JSON.stringify({ url: 'https://ir.bluemarq.com/bao-cao', title: 'Báo cáo', language: 'vn', text: 'Nội dung', assetUrls: [], externalLinks: [] })}\n`);
      await writeFile(join(root, 'asset-manifest.jsonl'), `${JSON.stringify({ pageUrl: 'https://ir.bluemarq.com/bao-cao', assetUrl: 'https://ir.bluemarq.com/uploads/report.pdf' })}\n`);

      const report = await curateDirectory(root, output);

      expect(report.counts.selectedPages).toBe(1);
      expect((await readFile(join(output, 'selected-pages.jsonl'), 'utf8'))).toContain('Báo cáo');
      expect((await readFile(join(output, 'selected-assets.jsonl'), 'utf8'))).toContain('report.pdf');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
