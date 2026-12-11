import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';

export async function listAssetFiles(directory: string): Promise<string[]> {
  const result: string[] = [];
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); } catch { return result; }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await listAssetFiles(path)); else result.push(path);
  }
  return result;
}

export function resolveAssetFile(files: string[], url: string): string | undefined {
  const filename = decodeURIComponent(basename(new URL(url).pathname)).replace(/[^\p{L}\p{N}._-]+/gu, '_') || 'asset.bin';
  const normalized = filename.toLowerCase();
  return files.find((file) => file.toLowerCase().endsWith(`-${normalized}`) || file.toLowerCase().endsWith(`\\${normalized}`));
}
