import { appendFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import type { ParsedDocument } from '../parser/parser.types.js';
import type { CrawlStorage, CrawlTarget } from '../crawl/crawl.service.js';

export class LocalCrawlStorage implements CrawlStorage {
  constructor(private readonly root: string) {}

  async saveRecords(records: ParsedDocument[], target: CrawlTarget): Promise<void> {
    await mkdir(this.root, { recursive: true });
    for (const record of records) {
      await appendFile(join(this.root, 'records.jsonl'), `${JSON.stringify({ ...record, target })}\n`, 'utf8');
    }
  }

  async saveAsset(url: string, response: Response, target: CrawlTarget): Promise<void> {
    if (!response.body) throw new Error(`Empty response body: ${url}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const hash = createHash('sha256').update(bytes).digest('hex');
    const filename = safeFilename(url);
    const directory = join(this.root, 'assets', target.lang, String(target.year));
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, `${hash.slice(0, 16)}-${filename}`), bytes);
  }

  async listFiles(): Promise<string[]> {
    const result: string[] = [];
    await visit(this.root, result);
    return result.filter((file) => !file.endsWith('records.jsonl'));
  }
}

function safeFilename(url: string): string {
  const pathname = new URL(url).pathname;
  const decoded = decodeURIComponent(basename(pathname));
  return decoded.replace(/[^\p{L}\p{N}._-]+/gu, '_') || 'document.bin';
}

async function visit(directory: string, result: string[]): Promise<void> {
  let entries: Array<{ name: string; isDirectory(): boolean }>;
  try {
    entries = await readdir(directory, { withFileTypes: true, encoding: 'utf8' });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await visit(path, result);
    else result.push(path);
  }
}
