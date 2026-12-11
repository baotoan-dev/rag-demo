import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CorpusCurator } from './corpus-curator.js';
import type { AssetInput, CurationReport, SitePageInput } from './curation.types.js';

export async function curateDirectory(inputDirectory: string, outputDirectory: string): Promise<CurationReport> {
  const pages = await readJsonLines<SitePageInput>(join(inputDirectory, 'pages.jsonl'));
  const assets = await readJsonLines<AssetInput>(join(inputDirectory, 'asset-manifest.jsonl'));
  const report = new CorpusCurator().curate({ pages, assets });
  await mkdir(outputDirectory, { recursive: true });
  await writeJsonLines(join(outputDirectory, 'selected-pages.jsonl'), report.pages);
  await writeJsonLines(join(outputDirectory, 'selected-assets.jsonl'), report.assets);
  await writeJsonLines(join(outputDirectory, 'excluded-items.jsonl'), report.excluded);
  await writeFile(join(outputDirectory, 'curation-report.json'), `${JSON.stringify(report.counts, null, 2)}\n`, 'utf8');
  return report;
}

async function readJsonLines<T>(path: string): Promise<T[]> {
  const content = await readFile(path, 'utf8');
  return content.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as T);
}

async function writeJsonLines(path: string, items: unknown[]): Promise<void> {
  await writeFile(path, items.map((item) => JSON.stringify(item)).join('\n') + (items.length ? '\n' : ''), 'utf8');
}
