import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExtractedDocument, ExtractionInput } from './extraction.types.js';
import { OcrPdfExtractor } from './ocr-extractor.js';
import type { SelectedAsset } from '../curation/curation.types.js';
import { listAssetFiles, resolveAssetFile } from './asset-files.js';
import { inferLanguageStatus } from './language-detection.js';

export interface OcrBatchInput {
  extractionDirectory: string;
  curatedDirectory: string;
  assetDirectory: string;
  outputDirectory: string;
  sourceUrls?: ReadonlySet<string>;
  extractor?: Pick<OcrPdfExtractor, 'extract'>;
}

export interface OcrBatchReport {
  documentsSelected: number;
  ocrCandidates: number;
  ocrProcessed: number;
  ocrRecovered: number;
  ocrFailed: number;
  unchanged: number;
  missingAssets: number;
}

export async function runOcrBatch(input: OcrBatchInput): Promise<OcrBatchReport> {
  const documents = await readJsonLines<ExtractedDocument>(join(input.extractionDirectory, 'extracted-documents.jsonl'));
  const assets = await readJsonLines<SelectedAsset>(join(input.curatedDirectory, 'selected-assets.jsonl'));
  const assetByUrl = new Map(assets.map((asset) => [asset.assetUrl, asset]));
  const localFiles = await listAssetFiles(input.assetDirectory);
  const report: OcrBatchReport = { documentsSelected: documents.length, ocrCandidates: 0, ocrProcessed: 0, ocrRecovered: 0, ocrFailed: 0, unchanged: 0, missingAssets: 0 };
  const outputPath = join(input.outputDirectory, 'extracted-documents.jsonl');
  const errorsPath = join(input.outputDirectory, 'extraction-errors.jsonl');
  await mkdir(input.outputDirectory, { recursive: true });
  await writeFile(outputPath, '', 'utf8');
  await writeFile(errorsPath, '', 'utf8');
  const extractor = input.extractor ?? new OcrPdfExtractor();

  const results = await mapWithConcurrency(documents, 4, async (document) => processDocument(document, assetByUrl, localFiles, extractor, input.sourceUrls));
  for (const result of results) {
    if (result.unchanged) report.unchanged += 1;
    if (result.ocrCandidate) report.ocrCandidates += 1;
    if (result.ocrProcessed) report.ocrProcessed += 1;
    if (result.recovered) report.ocrRecovered += 1;
    if (result.failed) report.ocrFailed += 1;
    if (result.missing) report.missingAssets += 1;
    await appendJson(outputPath, result.output);
    if (result.error) await appendJson(errorsPath, result.error);
  }
  await writeFile(join(input.outputDirectory, 'ocr-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

interface OcrDocumentResult {
  output: unknown;
  unchanged: boolean;
  ocrCandidate: boolean;
  ocrProcessed: boolean;
  recovered: boolean;
  failed: boolean;
  missing: boolean;
  error?: unknown;
}

async function processDocument(document: ExtractedDocument, assetByUrl: Map<string, SelectedAsset>, localFiles: string[], extractor: Pick<OcrPdfExtractor, 'extract'>, sourceUrls?: ReadonlySet<string>): Promise<OcrDocumentResult> {
  if (document.status === 'extracted' || (sourceUrls && !sourceUrls.has(document.sourceUrl))) return { output: document, unchanged: true, ocrCandidate: false, ocrProcessed: false, recovered: false, failed: false, missing: false };
  const asset = assetByUrl.get(document.sourceUrl);
  const localPath = asset ? resolveAssetFile(localFiles, asset.assetUrl) : undefined;
  if (!localPath) return { output: document, unchanged: false, ocrCandidate: true, ocrProcessed: false, recovered: false, failed: true, missing: true, error: { kind: 'asset', url: document.sourceUrl, message: 'ocr-local-asset-not-found' } };
  const ocr = await extractor.extract(localPath, { sourceUrl: document.sourceUrl, language: document.language, documentId: document.documentId, title: document.title });
  const sourceLanguages = asset?.languages.filter((language): language is 'vn' | 'en' => language === 'vn' || language === 'en') ?? [document.language];
  const replaced = { ...ocr, sourceType: 'asset' as const, sourcePageUrls: asset?.sourcePageUrls ?? document.sourcePageUrls, sourceLanguages, languageStatus: inferLanguageStatus(ocr.text, sourceLanguages) };
  return { output: replaced, unchanged: false, ocrCandidate: true, ocrProcessed: true, recovered: ocr.status === 'extracted', failed: ocr.status !== 'extracted', missing: false, error: ocr.status === 'extracted' ? undefined : { kind: 'asset', url: document.sourceUrl, message: 'ocr-extraction-failed', warnings: ocr.warnings } };
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function consume(): Promise<void> {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => consume()));
  return results;
}

async function readJsonLines<T>(path: string): Promise<T[]> {
  return (await readFile(path, 'utf8')).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as T);
}

async function appendJson(path: string, value: unknown): Promise<void> {
  await appendFile(path, `${JSON.stringify(value)}\n`, 'utf8');
}

