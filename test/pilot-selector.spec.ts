import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { selectPilot } from '../src/pilot/pilot-selector.js';

describe('pilot selector', () => {
  it('selects only primary detail candidates within deterministic limits', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-pilot-'));
    try {
      const input = join(root, 'input');
      const output = join(root, 'output');
      await mkdir(input, { recursive: true });
      const pages = [
        { url: 'https://ir.bluemarq.com/finance', title: 'Finance', language: 'vn', role: 'detail', priority: 'primary', trainingEligible: true, requiresReview: false, rawHtmlPath: 'raw/finance.html' },
        { url: 'https://ir.bluemarq.com/context', title: 'Context', language: 'vn', role: 'context', priority: 'primary', trainingEligible: true, requiresReview: false, rawHtmlPath: 'raw/context.html' },
        { url: 'https://ir.bluemarq.com/review', title: 'Review', language: 'vn', role: 'detail', priority: 'primary', trainingEligible: false, requiresReview: true, rawHtmlPath: 'raw/review.html' },
      ];
      const assets = [{ assetUrl: 'https://ir.bluemarq.com/a.pdf', extension: '.pdf', sourcePageUrls: ['https://ir.bluemarq.com/finance'], languages: ['vn'], trainingEligible: true, requiresReview: false }];
      await writeFile(join(input, 'selected-pages.jsonl'), `${pages.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8');
      await writeFile(join(input, 'selected-assets.jsonl'), `${assets.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8');

      const report = await selectPilot({ curatedDirectory: input, outputDirectory: output, pageLimit: 1, assetLimit: 1 });
      expect(report.pagesSelected).toBe(1);
      expect(report.assetsSelected).toBe(1);
      expect((await readFile(join(output, 'selected-pages.jsonl'), 'utf8'))).toContain('/finance');
      expect((await readFile(join(output, 'selected-pages.jsonl'), 'utf8'))).not.toContain('/context');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
