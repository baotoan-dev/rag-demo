import { UrlNormalizer } from './url-normalizer.js';

export type SourceKind = 'kinhdoanh' | 'bctc' | 'dhcd' | 'quantri' | 'batthuong' | 'dieule';
type FetchLike = typeof fetch;

export interface BlumarqSourceOptions {
  baseUrl?: string;
  userAgent?: string;
  fetch?: FetchLike;
  requestTimeoutMs?: number;
}

export class BlumarqSource {
  private readonly baseUrl: URL;
  private readonly userAgent: string;
  private readonly fetcher: FetchLike;
  private readonly requestTimeoutMs: number;

  constructor(options: BlumarqSourceOptions = {}) {
    this.baseUrl = new URL(options.baseUrl ?? 'https://ir.bluemarq.com');
    this.userAgent = options.userAgent ?? 'ir-crawl-demo/0.1 (+public-data-crawler)';
    this.fetcher = options.fetch ?? fetch;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    if (!Number.isInteger(this.requestTimeoutMs) || this.requestTimeoutMs <= 0) throw new Error('requestTimeoutMs must be a positive integer');
  }

  fragmentUrl(kind: SourceKind, lang: 'vn' | 'en', year: number): URL {
    return UrlNormalizer.canonicalize(`/cbtt/${kind}/${lang}/${year}`, this.baseUrl);
  }

  async fetchFragment(kind: SourceKind, lang: 'vn' | 'en', year: number): Promise<string> {
    const response = await this.fetchWithRetry(this.fragmentUrl(kind, lang, year));
    return response.text();
  }

  async fetchSitemap(): Promise<string> {
    const response = await this.fetchWithRetry(UrlNormalizer.canonicalize('/sitemap.xml', this.baseUrl));
    return response.text();
  }

  async fetchDetail(url: string): Promise<string> {
    const response = await this.fetchWithRetry(UrlNormalizer.canonicalize(url, this.baseUrl));
    return response.text();
  }

  async fetchPage(url: string): Promise<string> {
    return this.fetchDetail(url);
  }

  async fetchPageResponse(url: string, headers: Record<string, string> = {}): Promise<Response> {
    return this.fetchWithRetry(UrlNormalizer.canonicalize(url, this.baseUrl), headers, true);
  }

  async download(url: string, headers: Record<string, string> = {}): Promise<Response> {
    return this.fetchWithRetry(UrlNormalizer.canonicalize(url, this.baseUrl), headers);
  }

  private async fetchWithRetry(url: URL, extraHeaders: Record<string, string> = {}, allowNotModified = false): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetcher(url.href, {
          headers: { 'user-agent': this.userAgent, accept: 'text/html,application/pdf,*/*', ...extraHeaders },
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 200 * 2 ** attempt));
        continue;
      }

      if (response.ok || (allowNotModified && response.status === 304)) return response;
      if (![408, 429, 500, 502, 503, 504].includes(response.status)) {
        throw new Error(`Source request failed with HTTP ${response.status}: ${url.href}`);
      }
      lastError = new Error(`Retryable source response HTTP ${response.status}: ${url.href}`);
      await new Promise((resolve) => setTimeout(resolve, 200 * 2 ** attempt));
    }
    throw lastError instanceof Error ? lastError : new Error(`Source request failed: ${url.href}`);
  }
}
