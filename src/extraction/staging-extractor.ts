import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HtmlTextExtractor, PdfTextExtractor } from './extractors.js';
import type { ExtractedDocument } from './extraction.types.js';
import type { SelectedAsset, SelectedPage } from '../curation/curation.types.js';
import { listAssetFiles, resolveAssetFile } from './asset-files.js';
import { inferLanguageStatus } from './language-detection.js';

export interface StagingExtractionInput {
  curatedDirectory: string;
  rawDirectory: string;
  assetDirectory: string;
  outputDirectory: string;
  pageLimit?: number;
  assetLimit?: number;
}

export interface StagingExtractionReport {
  pagesSelected: number;
  pagesExtracted: number;
  assetsSelected: number;
  assetsProcessed: number;
  assetsExtracted: number;
  missingAssets: number;
  ocrRequired: number;
  failed: number;
}

export class StagingExtractor {
  constructor(
    private readonly htmlExtractor = new HtmlTextExtractor(),
    private readonly pdfExtractor = new PdfTextExtractor(),
  ) {}

  async run(input: StagingExtractionInput): Promise<StagingExtractionReport> {
    const pages = await readJsonLines<SelectedPage>(join(input.curatedDirectory, 'selected-pages.jsonl'));
    const assets = await readJsonLines<SelectedAsset>(join(input.curatedDirectory, 'selected-assets.jsonl'));
    const pageCandidates = pages.filter((page) => page.trainingEligible && page.rawHtmlPath).slice(0, input.pageLimit ?? 50);
    const assetCandidates = assets.filter((asset) => asset.trainingEligible && asset.extension === '.pdf' && asset.languages.some((language) => language === 'vn' || language === 'en')).slice(0, input.assetLimit ?? 50);
    const report: StagingExtractionReport = {
      pagesSelected: pageCandidates.length,
      pagesExtracted: 0,
      assetsSelected: assetCandidates.length,
      assetsProcessed: 0,
      assetsExtracted: 0,
      missingAssets: 0,
      ocrRequired: 0,
      failed: 0,
    };
    const output = join(input.outputDirectory, 'extracted-documents.jsonl');
    const errors = join(input.outputDirectory, 'extraction-errors.jsonl');
    await mkdir(input.outputDirectory, { recursive: true });
    await writeFile(output, '', 'utf8');
    await writeFile(errors, '', 'utf8');

    for (const page of pageCandidates) {
      try {
        const html = await readFile(join(input.rawDirectory, page.rawHtmlPath!), 'utf8');
        const extracted = await this.htmlExtractor.extract(html, { sourceUrl: page.url, language: page.language as 'vn' | 'en', documentId: page.url, title: page.title });
        await appendJson(output, { ...extracted, sourceType: 'html', sourceLanguages: [page.language as 'vn' | 'en'], languageStatus: 'single', priority: page.priority });
        if (extracted.status === 'extracted') report.pagesExtracted += 1;
        if (extracted.status === 'extraction-failed') {
          report.failed += 1;
          await appendJson(errors, { kind: 'page', url: page.url, message: 'extraction-failed', warnings: extracted.warnings });
        }
        if (extracted.status === 'ocr-required') report.ocrRequired += 1;
      } catch (error) {
        report.failed += 1;
        await appendJson(errors, { kind: 'page', url: page.url, message: errorMessage(error) });
      }
    }

    const localFiles = await listAssetFiles(input.assetDirectory);
    for (const asset of assetCandidates) {
      const localPath = resolveAssetFile(localFiles, asset.assetUrl);
      if (!localPath) {
        report.missingAssets += 1;
        await appendJson(errors, { kind: 'asset', url: asset.assetUrl, message: 'local-asset-not-found' });
        continue;
      }
      try {
        const data = await readFile(localPath);
        const sourceLanguages = asset.languages.filter((language): language is 'vn' | 'en' => language === 'vn' || language === 'en');
        const language = sourceLanguages.length === 1 && sourceLanguages[0] === 'en' ? 'en' : 'vn';
        const extracted = await this.pdfExtractor.extract(data, { sourceUrl: asset.assetUrl, language, documentId: asset.assetUrl });
        await appendJson(output, { ...extracted, sourceType: 'asset', sourcePageUrls: asset.sourcePageUrls, sourceLanguages, languageStatus: inferLanguageStatus(extracted.text, sourceLanguages) });
        report.assetsProcessed += 1;
        if (extracted.status === 'extraction-failed') {
          report.failed += 1;
          await appendJson(errors, { kind: 'asset', url: asset.assetUrl, message: 'extraction-failed', warnings: extracted.warnings });
        } else {
          report.assetsExtracted += 1;
        }
        if (extracted.status === 'ocr-required') report.ocrRequired += 1;
      } catch (error) {
        report.failed += 1;
        await appendJson(errors, { kind: 'asset', url: asset.assetUrl, message: errorMessage(error) });
      }
    }

    await writeFile(join(input.outputDirectory, 'extraction-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return report;
  }
}

async function readJsonLines<T>(path: string): Promise<T[]> {
  const content = await readFile(path, 'utf8');
  return content.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as T);
}

async function appendJson(path: string, value: unknown): Promise<void> {
  await appendFile(path, `${JSON.stringify(value)}\n`, 'utf8');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
