import { SitePageParser, SitePageRecord } from './site-page.parser.js';
import { acquireCrawlLock, readCrawlCheckpoint, writeCrawlCheckpoint } from './crawl-state.js';

export interface SiteCrawlSource {
  fetchSitemap(): Promise<string>;
  fetchPage(url: string): Promise<string>;
  fetchPageResponse?(url: string, headers?: Record<string, string>): Promise<Response>;
  download(url: string): Promise<Response>;
}

export interface PageValidators { etag?: string; lastModified?: string; }

export interface SiteCrawlStorage {
  savePage(page: SitePageRecord, html: string): Promise<void>;
  getPageValidators?(url: string): Promise<PageValidators | undefined>;
  savePageValidators?(url: string, validators: PageValidators): Promise<void>;
  saveRelatedLink(pageUrl: string, relatedUrl: string): Promise<void>;
  saveAssetReference(pageUrl: string, assetUrl: string): Promise<void>;
  saveAsset(url: string, response: Response): Promise<void>;
}

export interface SiteCrawlInput {
  maxPages?: number;
  downloadAssets?: boolean;
  requestDelayMs?: number;
  checkpointPath?: string;
  resume?: boolean;
  lockPath?: string;
}

export interface SiteCrawlSummary {
  discovered: number;
  pages: number;
  failedPages: number;
  assets: number;
  relatedLinks: number;
  unchangedPages: number;
  errors: Array<{ url: string; message: string }>;
}

export class SiteCrawler {
  private readonly parser = new SitePageParser('ir.bluemarq.com');

  constructor(
    private readonly source: SiteCrawlSource,
    private readonly storage: SiteCrawlStorage,
  ) {}

  async crawl(input: SiteCrawlInput = {}): Promise<SiteCrawlSummary> {
    const releaseLock = input.lockPath ? await acquireCrawlLock(input.lockPath) : undefined;
    try {
      const saved = input.resume && input.checkpointPath ? await readCrawlCheckpoint(input.checkpointPath) : undefined;
      const sitemap = saved ? undefined : await this.source.fetchSitemap();
      const queue = saved?.queue ?? uniqueUrls(parseSitemap(sitemap ?? ''));
      const queued = new Set(saved?.queued ?? queue);
      const visited = new Set(saved?.visited ?? []);
      const downloadedAssets = new Set(saved?.downloadedAssets ?? []);
      const summary: SiteCrawlSummary = saved?.summary ?? { discovered: queue.length, pages: 0, failedPages: 0, assets: 0, relatedLinks: 0, unchangedPages: 0, errors: [] };
      summary.unchangedPages ??= 0;
      const runId = saved?.runId ?? new Date().toISOString().replace(/[^0-9]/gu, '');
    const maxPages = input.maxPages ?? Number.POSITIVE_INFINITY;

    for (let index = saved?.nextIndex ?? 0; index < queue.length && summary.pages < maxPages; index += 1) {
      const url = queue[index];
      if (visited.has(url)) continue;
      visited.add(url);
      try {
        const validators = await this.storage.getPageValidators?.(url);
        const headers: Record<string, string> = {};
        if (validators?.etag) headers['if-none-match'] = validators.etag;
        if (validators?.lastModified) headers['if-modified-since'] = validators.lastModified;
        let html: string;
        let responseValidators: PageValidators | undefined;
        if (this.source.fetchPageResponse) {
          const response = await this.source.fetchPageResponse(url, headers);
          if (response.status === 304) {
            summary.unchangedPages += 1;
            continue;
          }
          if (!response.ok) throw new Error(`Page request failed with HTTP ${response.status}: ${url}`);
          html = await response.text();
          responseValidators = { etag: response.headers.get('etag') ?? undefined, lastModified: response.headers.get('last-modified') ?? undefined };
        } else {
          html = await this.source.fetchPage(url);
        }
        const page = this.parser.parse(html, new URL(url));
        await this.storage.savePage(page, html);
        if (responseValidators && (responseValidators.etag || responseValidators.lastModified)) await this.storage.savePageValidators?.(url, responseValidators);
        summary.pages += 1;

        for (const relatedUrl of page.externalLinks) {
          await this.storage.saveRelatedLink(page.url, relatedUrl);
          summary.relatedLinks += 1;
        }
        for (const assetUrl of page.assetUrls) {
          await this.storage.saveAssetReference(page.url, assetUrl);
          if (input.downloadAssets && !downloadedAssets.has(assetUrl)) {
            downloadedAssets.add(assetUrl);
            const response = await this.source.download(assetUrl);
            if (!response.ok) throw new Error(`Asset download failed with HTTP ${response.status}: ${assetUrl}`);
            await this.storage.saveAsset(assetUrl, response);
            summary.assets += 1;
          }
        }
        for (const internalUrl of page.internalLinks) {
          if (!queued.has(internalUrl)) {
            queued.add(internalUrl);
            queue.push(internalUrl);
          }
        }
        if ((input.requestDelayMs ?? 0) > 0) await delay(input.requestDelayMs ?? 0);
      } catch (error) {
        summary.failedPages += 1;
        summary.errors.push({ url, message: error instanceof Error ? error.message : String(error) });
      } finally {
        if (input.checkpointPath) await writeCrawlCheckpoint(input.checkpointPath, { schemaVersion: 'site-crawl-checkpoint-v1', status: 'running', runId, queue, queued: [...queued], visited: [...visited], downloadedAssets: [...downloadedAssets], nextIndex: index + 1, summary });
      }
    }

    summary.discovered = queue.length;
    if (input.checkpointPath) await writeCrawlCheckpoint(input.checkpointPath, { schemaVersion: 'site-crawl-checkpoint-v1', status: 'completed', runId, queue, queued: [...queued], visited: [...visited], downloadedAssets: [...downloadedAssets], nextIndex: queue.length, summary });
    return summary;
    } finally {
      await releaseLock?.();
    }
  }
}

function parseSitemap(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map((match) => decodeXml(match[1]));
}

function uniqueUrls(urls: string[]): string[] {
  return [...new Set(urls.map((url) => new URL(url).href))];
}

function decodeXml(value: string): string {
  return value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
