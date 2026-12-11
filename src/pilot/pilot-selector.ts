import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SelectedAsset, SelectedPage } from '../curation/curation.types.js';

export interface PilotSelectionInput {
  curatedDirectory: string;
  outputDirectory: string;
  pageLimit?: number;
  assetLimit?: number;
}

export interface PilotSelectionReport {
  pagesSelected: number;
  assetsSelected: number;
  pagesRequested: number;
  assetsRequested: number;
  excludedFromPilot: number;
  policy: string;
}

export async function selectPilot(input: PilotSelectionInput): Promise<PilotSelectionReport> {
  const pages = await readJsonLines<SelectedPage>(join(input.curatedDirectory, 'selected-pages.jsonl'));
  const assets = await readJsonLines<SelectedAsset>(join(input.curatedDirectory, 'selected-assets.jsonl'));
  const pageLimit = input.pageLimit ?? 20;
  const assetLimit = input.assetLimit ?? 0;
  if (!Number.isInteger(pageLimit) || pageLimit <= 0 || !Number.isInteger(assetLimit) || assetLimit < 0) throw new Error('Pilot limits must be non-negative integers; page limit must be positive');

  const pilotPages = pages
    .filter((page) => page.trainingEligible && !page.requiresReview && page.priority === 'primary' && page.role === 'detail' && page.rawHtmlPath)
    .sort(comparePages)
    .slice(0, pageLimit);
  const pilotAssets = assets
    .filter((asset) => asset.trainingEligible && !asset.requiresReview && asset.extension === '.pdf' && asset.sourcePageUrls.length > 0)
    .sort(compareAssets)
    .slice(0, assetLimit);
  const excludedFromPilot = pages.length + assets.length - pilotPages.length - pilotAssets.length;
  const report: PilotSelectionReport = {
    pagesSelected: pilotPages.length,
    assetsSelected: pilotAssets.length,
    pagesRequested: pageLimit,
    assetsRequested: assetLimit,
    excludedFromPilot,
    policy: 'primary detail pages; optional same-host PDFs controlled by assetLimit; no sensitivity flags; bounded deterministic pilot; no approval implied',
  };
  await mkdir(input.outputDirectory, { recursive: true });
  await writeJsonLines(join(input.outputDirectory, 'selected-pages.jsonl'), pilotPages);
  await writeJsonLines(join(input.outputDirectory, 'selected-assets.jsonl'), pilotAssets);
  await writeFile(join(input.outputDirectory, 'pilot-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

function comparePages(left: SelectedPage, right: SelectedPage): number {
  return `${left.language}:${left.url}`.localeCompare(`${right.language}:${right.url}`);
}

function compareAssets(left: SelectedAsset, right: SelectedAsset): number {
  return left.assetUrl.localeCompare(right.assetUrl);
}

async function readJsonLines<T>(path: string): Promise<T[]> {
  const content = await readFile(path, 'utf8');
  return content.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as T);
}

async function writeJsonLines(path: string, items: unknown[]): Promise<void> {
  await writeFile(path, items.map((item) => JSON.stringify(item)).join('\n') + (items.length ? '\n' : ''), 'utf8');
}
