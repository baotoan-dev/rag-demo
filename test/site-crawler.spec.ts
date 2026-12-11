import { describe, expect, it } from 'vitest';
import { SiteCrawler, SiteCrawlStorage, SiteCrawlSource } from '../src/site/site-crawler.js';

describe('SiteCrawler', () => {
  it('seeds from sitemap and follows same-host links without crawling external links', async () => {
    const source: SiteCrawlSource = {
      fetchSitemap: async () => '<urlset><url><loc>https://ir.bluemarq.com/</loc></url></urlset>',
      fetchPage: async (url) => url.endsWith('/')
        ? '<html><body><a href="/detail">Detail</a><a href="https://other.example/x">External</a></body></html>'
        : '<html><body><h1>Detail</h1></body></html>',
      download: async () => new Response('asset'),
    };
    const pages: string[] = [];
    const related: string[] = [];
    const storage: SiteCrawlStorage = {
      savePage: async (page) => { pages.push(page.url); },
      saveRelatedLink: async (_page, url) => { related.push(url); },
      saveAssetReference: async () => undefined,
      saveAsset: async () => undefined,
    };

    const summary = await new SiteCrawler(source, storage).crawl({ maxPages: 10, downloadAssets: false });

    expect(summary.pages).toBe(2);
    expect(pages).toEqual(['https://ir.bluemarq.com/','https://ir.bluemarq.com/detail']);
    expect(related).toEqual(['https://other.example/x']);
  });
});
