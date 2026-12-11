import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalCrawlStorage } from '../src/storage/local-crawl.storage.js';

describe('LocalCrawlStorage', () => {
  it('persists metadata as JSONL and streams an asset to disk', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-crawl-'));
    try {
      const storage = new LocalCrawlStorage(root);
      const target = { kind: 'bctc' as const, lang: 'vn' as const, year: 2026 };
      await storage.saveRecords([{ title: 'Report', fileUrls: [], category: 'bctc', year: 2026, language: 'vn', rawMetadata: {} }], target);
      await storage.saveAsset('https://ir.bluemarq.com/uploads/topics/report.pdf', new Response('pdf'), target);

      expect((await readFile(join(root, 'records.jsonl'), 'utf8'))).toContain('"title":"Report"');
      const files = await storage.listFiles();
      expect(files).toHaveLength(1);
      expect(await readFile(files[0], 'utf8')).toBe('pdf');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
