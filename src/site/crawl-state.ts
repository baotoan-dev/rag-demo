import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { SiteCrawlSummary } from './site-crawler.js';

export interface SiteCrawlCheckpoint {
  schemaVersion: 'site-crawl-checkpoint-v1';
  status: 'running' | 'completed';
  runId: string;
  queue: string[];
  queued: string[];
  visited: string[];
  downloadedAssets: string[];
  nextIndex: number;
  summary: SiteCrawlSummary;
  updatedAt?: string;
}

export async function readCrawlCheckpoint(path: string): Promise<SiteCrawlCheckpoint | undefined> {
  try { return JSON.parse(await readFile(path, 'utf8')) as SiteCrawlCheckpoint; } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function writeCrawlCheckpoint(path: string, checkpoint: SiteCrawlCheckpoint): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${checkpoint.runId}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ ...checkpoint, updatedAt: new Date().toISOString() }, null, 2)}\n`, 'utf8');
  await rename(temporary, path);
}

export async function acquireCrawlLock(path: string, staleAfterMs = 6 * 60 * 60 * 1000): Promise<() => Promise<void>> {
  await mkdir(dirname(path), { recursive: true });
  const owner = randomUUID();
  try {
    const handle = await open(path, 'wx');
    await handle.writeFile(JSON.stringify({ owner, pid: process.pid, acquiredAt: new Date().toISOString() }));
    await handle.close();
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    try {
      const age = Date.now() - (await stat(path)).mtimeMs;
      if (age > staleAfterMs) {
        await rm(path, { force: true });
        return acquireCrawlLock(path, staleAfterMs);
      }
    } catch { /* preserve the lock error below */ }
    throw new Error(`Crawl already locked: ${path}`);
  }
  return async () => {
    try {
      const content = JSON.parse(await readFile(path, 'utf8')) as { owner?: string };
      if (content.owner === owner) await rm(path, { force: true });
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  };
}
