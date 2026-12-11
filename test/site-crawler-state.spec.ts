import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SiteCrawler, SiteCrawlStorage, SiteCrawlSource } from '../src/site/site-crawler.js';

function storage(pages: string[]): SiteCrawlStorage {
  return {
    savePage: async (page) => { pages.push(page.url); },
    saveRelatedLink: async () => undefined,
    saveAssetReference: async () => undefined,
    saveAsset: async () => undefined,
  };
}

describe('site crawl checkpoint and lock', () => {
  it('resumes from the persisted queue position without revisiting completed pages', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-crawl-state-'));
    try {
      const checkpoint = join(root, 'checkpoint.json');
      await writeFile(checkpoint, JSON.stringify({
        schemaVersion: 'site-crawl-checkpoint-v1', status: 'running', runId: 'run-1',
        queue: ['https://ir.bluemarq.com/first', 'https://ir.bluemarq.com/second'], queued: ['https://ir.bluemarq.com/first', 'https://ir.bluemarq.com/second'],
        visited: ['https://ir.bluemarq.com/first'], downloadedAssets: [], nextIndex: 1,
        summary: { discovered: 2, pages: 1, failedPages: 0, assets: 0, relatedLinks: 0, errors: [] }, updatedAt: new Date().toISOString(),
      }), 'utf8');
      const fetched: string[] = [];
      const source: SiteCrawlSource = {
        fetchSitemap: async () => '<urlset><url><loc>https://ir.bluemarq.com/first</loc></url><url><loc>https://ir.bluemarq.com/second</loc></url></urlset>',
        fetchPage: async (url) => { fetched.push(url); return '<html><body><h1>second</h1></body></html>'; },
        download: async () => new Response('asset'),
      };
      const pages: string[] = [];
      const summary = await new SiteCrawler(source, storage(pages)).crawl({ checkpointPath: checkpoint, resume: true });
      expect(fetched).toEqual(['https://ir.bluemarq.com/second']);
      expect(summary.pages).toBe(2);
      expect(JSON.parse(await readFile(checkpoint, 'utf8')).status).toBe('completed');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a second crawl while the lock is held', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-crawl-lock-'));
    try {
      const lockPath = join(root, 'crawl.lock');
      const source: SiteCrawlSource = { fetchSitemap: async () => '<urlset/>', fetchPage: async () => '', download: async () => new Response('asset') };
      await writeFile(lockPath, JSON.stringify({ owner: 'other-process', pid: 1, acquiredAt: new Date().toISOString() }), 'utf8');
      await expect(new SiteCrawler(source, storage([])).crawl({ lockPath })).rejects.toThrow('already locked');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('skips unchanged pages using conditional response validators', async () => {
    let parsed = false;
    const source: SiteCrawlSource = {
      fetchSitemap: async () => '<urlset><url><loc>https://ir.bluemarq.com/unchanged</loc></url></urlset>',
      fetchPage: async () => { throw new Error('legacy fetch should not be used'); },
      fetchPageResponse: async () => new Response(null, { status: 304 }),
      download: async () => new Response('asset'),
    };
    const storage: SiteCrawlStorage = {
      getPageValidators: async () => ({ etag: 'etag-1', lastModified: 'yesterday' }),
      savePage: async () => { parsed = true; },
      saveRelatedLink: async () => undefined,
      saveAssetReference: async () => undefined,
      saveAsset: async () => undefined,
    };
    const summary = await new SiteCrawler(source, storage).crawl();
    expect(summary.unchangedPages).toBe(1);
    expect(parsed).toBe(false);
  });
});
