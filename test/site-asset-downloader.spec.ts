import { describe, expect, it } from 'vitest';
import { SiteAssetDownloader, SiteAssetStorage, SiteAssetSource } from '../src/site/site-asset-downloader.js';

describe('SiteAssetDownloader', () => {
  it('downloads each unique asset once and continues after an individual failure', async () => {
    const downloaded: string[] = [];
    const source: SiteAssetSource = {
      download: async (url) => {
        downloaded.push(url);
        if (url.endsWith('broken.pdf')) return new Response('broken', { status: 404 });
        return new Response('asset', { status: 200 });
      },
    };
    const storage: SiteAssetStorage = { saveAsset: async () => undefined };

    const summary = await new SiteAssetDownloader(source, storage).download([
      'https://ir.bluemarq.com/a.pdf',
      'https://ir.bluemarq.com/a.pdf',
      'https://ir.bluemarq.com/broken.pdf',
    ]);

    expect(downloaded).toEqual(['https://ir.bluemarq.com/a.pdf', 'https://ir.bluemarq.com/broken.pdf']);
    expect(summary.downloaded).toBe(1);
    expect(summary.failed).toBe(1);
  });

  it('skips assets already present in resumable storage', async () => {
    const downloaded: string[] = [];
    const source: SiteAssetSource = { download: async (url) => { downloaded.push(url); return new Response('asset', { status: 200 }); } };
    const storage: SiteAssetStorage = { hasAsset: async (url) => url.endsWith('existing.pdf'), saveAsset: async () => undefined };
    const summary = await new SiteAssetDownloader(source, storage).download(['https://ir.bluemarq.com/existing.pdf', 'https://ir.bluemarq.com/new.pdf']);
    expect(downloaded).toEqual(['https://ir.bluemarq.com/new.pdf']);
    expect(summary.skipped).toBe(1);
    expect(summary.downloaded).toBe(1);
  });

  it('bounds concurrent asset requests', async () => {
    let active = 0;
    let maximumActive = 0;
    const source: SiteAssetSource = {
      download: async () => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await new Promise((resolve) => setTimeout(resolve, 10));
        active -= 1;
        return new Response('asset', { status: 200 });
      },
    };
    const storage: SiteAssetStorage = { saveAsset: async () => undefined };
    const summary = await new SiteAssetDownloader(source, storage).download(['a', 'b', 'c', 'd'], 0, 2);
    expect(maximumActive).toBe(2);
    expect(summary.downloaded).toBe(4);
  });
});
