import { describe, expect, it } from 'vitest';
import { CrawlService, CrawlStorage, CrawlSource } from '../src/crawl/crawl.service.js';

describe('CrawlService', () => {
  it('crawls selected targets and persists parsed records', async () => {
    const source: CrawlSource = {
      fetchFragment: async () => '<tr value1="2026"><th><a href="/uploads/topics/report.pdf">Report</a></th><td>11/12/2026</td></tr>',
      download: async () => new Response('pdf-content', { status: 200 }),
    };
    const storage: CrawlStorage = {
      saveRecords: async (records) => { saved.push(...records); },
      saveAsset: async () => undefined,
    };
    const saved: unknown[] = [];
    const service = new CrawlService(source, storage);

    const summary = await service.crawl({ years: [2026], languages: ['vn'], kinds: ['bctc'], downloadLimit: 1 });

    expect(summary.targets).toBe(1);
    expect(summary.records).toBe(1);
    expect(summary.assets).toBe(1);
    expect(saved).toHaveLength(1);
  });

  it('keeps one failed target from stopping other targets', async () => {
    const source: CrawlSource = {
      fetchFragment: async (_kind, _lang, year) => year === 2025 ? Promise.reject(new Error('temporary failure')) : '<tr><th>OK</th></tr>',
      download: async () => new Response('pdf-content'),
    };
    const storage: CrawlStorage = { saveRecords: async () => undefined, saveAsset: async () => undefined };

    const summary = await new CrawlService(source, storage).crawl({ years: [2025, 2026], languages: ['vn'], kinds: ['bctc'] });

    expect(summary.targets).toBe(2);
    expect(summary.failedTargets).toBe(1);
    expect(summary.succeededTargets).toBe(1);
  });
});
