import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { StagingExtractor } from '../src/extraction/staging-extractor.js';

describe('StagingExtractor', () => {
  it('extracts selected HTML pages and reports unavailable local assets', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-extract-'));
    try {
      await mkdir(join(root, 'raw-html'), { recursive: true });
      await writeFile(join(root, 'raw-html', 'page.html'), '<html><body><main><h1>Financial report</h1></main></body></html>');
      const curated = join(root, 'curated');
      const output = join(root, 'output');
      await mkdir(curated);
      await writeFile(join(curated, 'selected-pages.jsonl'), `${JSON.stringify({ url: 'https://ir.bluemarq.com/report', title: 'Financial report', language: 'en', trainingEligible: true, priority: 'primary', rawHtmlPath: 'raw-html/page.html' })}\n`);
      await writeFile(join(curated, 'selected-assets.jsonl'), `${JSON.stringify({ assetUrl: 'https://ir.bluemarq.com/uploads/report.pdf', extension: '.pdf', sourcePageUrls: [], languages: ['vn'], trainingEligible: true })}\n`);

      const report = await new StagingExtractor().run({ curatedDirectory: curated, rawDirectory: root, assetDirectory: join(root, 'assets'), outputDirectory: output, pageLimit: 1, assetLimit: 1 });

      expect(report.pagesExtracted).toBe(1);
      expect(report.missingAssets).toBe(1);
      expect((await readFile(join(output, 'extracted-documents.jsonl'), 'utf8'))).toContain('Financial report');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
