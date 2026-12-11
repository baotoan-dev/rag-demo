import { appendFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import type { PageValidators, SiteCrawlStorage } from './site-crawler.js';
import type { SitePageRecord } from './site-page.parser.js';

export class LocalSiteStorage implements SiteCrawlStorage {
  private validators?: Record<string, PageValidators>;

  constructor(private readonly root: string) {}

  async savePage(page: SitePageRecord, html: string): Promise<void> {
    const pageHash = hash(page.url);
    const rawDirectory = join(this.root, 'raw-html');
    await mkdir(rawDirectory, { recursive: true });
    await writeFile(join(rawDirectory, `${pageHash}.html`), html, 'utf8');
    await appendFile(join(this.root, 'pages.jsonl'), `${JSON.stringify({ ...page, rawHtml: `raw-html/${pageHash}.html`, crawledAt: new Date().toISOString() })}\n`, 'utf8');
  }

  async saveRelatedLink(pageUrl: string, relatedUrl: string): Promise<void> {
    await appendFile(join(this.root, 'related-links.jsonl'), `${JSON.stringify({ pageUrl, relatedUrl, crawledAt: new Date().toISOString() })}\n`, 'utf8');
  }

  async saveAssetReference(pageUrl: string, assetUrl: string): Promise<void> {
    await appendFile(join(this.root, 'asset-manifest.jsonl'), `${JSON.stringify({ pageUrl, assetUrl, crawledAt: new Date().toISOString() })}\n`, 'utf8');
  }

  async saveAsset(url: string, response: Response): Promise<void> {
    if (!response.body) throw new Error(`Empty asset response body: ${url}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const directory = join(this.root, 'assets');
    await mkdir(directory, { recursive: true });
    const assetHash = createHash('sha256').update(bytes).digest('hex');
    await writeFile(join(directory, `${assetHash.slice(0, 16)}-${safeFilename(url)}`), bytes);
  }

  async hasAsset(url: string): Promise<boolean> {
    const directory = join(this.root, 'assets');
    const filename = safeFilename(url).toLowerCase();
    try {
      const files = await readdir(directory);
      return files.some((file) => file.toLowerCase().endsWith(`-${filename}`));
    } catch {
      return false;
    }
  }

  async getPageValidators(url: string): Promise<PageValidators | undefined> {
    this.validators ??= await this.readValidators();
    return this.validators[url];
  }

  async savePageValidators(url: string, validators: PageValidators): Promise<void> {
    this.validators ??= await this.readValidators();
    this.validators[url] = validators;
    await writeFile(join(this.root, 'page-validators.json'), `${JSON.stringify(this.validators, null, 2)}\n`, 'utf8');
  }

  async listRawHtml(): Promise<string[]> {
    try {
      return (await readdir(join(this.root, 'raw-html'))).map((file) => join(this.root, 'raw-html', file));
    } catch {
      return [];
    }
  }

  private async readValidators(): Promise<Record<string, PageValidators>> {
    try { return JSON.parse(await readFile(join(this.root, 'page-validators.json'), 'utf8')) as Record<string, PageValidators>; } catch { return {}; }
  }
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeFilename(url: string): string {
  const decoded = decodeURIComponent(basename(new URL(url).pathname));
  return decoded.replace(/[^\p{L}\p{N}._-]+/gu, '_') || 'asset.bin';
}
