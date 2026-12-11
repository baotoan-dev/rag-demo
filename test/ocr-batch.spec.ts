import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runOcrBatch } from '../src/extraction/ocr-batch.js';

describe('OCR batch stage', () => {
  it('replaces only blocked asset documents and preserves successful records', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-ocr-batch-'));
    try {
      const extraction = join(root, 'extraction'); const curated = join(root, 'curated'); const assets = join(root, 'assets'); const output = join(root, 'output');
      await Promise.all([mkdir(extraction), mkdir(curated), mkdir(assets)]);
      await writeFile(join(extraction, 'extracted-documents.jsonl'), `${JSON.stringify({ documentId: 'html-1', sourceUrl: 'https://ir.bluemarq.com/page', language: 'vn', status: 'extracted', extractionMethod: 'html', sourceType: 'html', text: 'html', pages: [], pageCount: 1 })}\n${JSON.stringify({ documentId: 'pdf-1', sourceUrl: 'https://ir.bluemarq.com/report.pdf', language: 'vn', status: 'ocr-required', extractionMethod: 'pdf-text', sourceType: 'asset', text: '', pages: [], pageCount: 1 })}\n`, 'utf8');
      await writeFile(join(curated, 'selected-assets.jsonl'), `${JSON.stringify({ assetUrl: 'https://ir.bluemarq.com/report.pdf', languages: ['vn'], sourcePageUrls: ['https://ir.bluemarq.com/page'] })}\n`, 'utf8');
      await writeFile(join(assets, 'hash-report.pdf'), 'pdf', 'utf8');
      const report = await runOcrBatch({
        extractionDirectory: extraction,
        curatedDirectory: curated,
        assetDirectory: assets,
        outputDirectory: output,
        extractor: {
          extract: async () => ({
            documentId: 'pdf-1', sourceUrl: 'https://ir.bluemarq.com/report.pdf', language: 'vn', status: 'extracted', extractionMethod: 'pdf-ocr',
            text: 'ocr text', pages: [{ pageNumber: 1, text: 'ocr text' }], pageCount: 1, contentHash: 'ocr-hash', warnings: ['ocr:tesseract:v5'],
          }),
        },
      });
      const records = (await readFile(join(output, 'extracted-documents.jsonl'), 'utf8')).trim().split(/\r?\n/).map((line) => JSON.parse(line));
      expect(report.ocrCandidates).toBe(1);
      expect(report.ocrRecovered).toBe(1);
      expect(records.find((record) => record.documentId === 'html-1').text).toBe('html');
      expect(records.find((record) => record.documentId === 'pdf-1').extractionMethod).toBe('pdf-ocr');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('can limit OCR to selected source URLs while preserving other records', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-ocr-filter-'));
    try {
      const extraction = join(root, 'extraction'); const curated = join(root, 'curated'); const assets = join(root, 'assets'); const output = join(root, 'output');
      await Promise.all([mkdir(extraction), mkdir(curated), mkdir(assets)]);
      const records = [
        { documentId: 'pdf-1', sourceUrl: 'https://ir.bluemarq.com/selected.pdf', language: 'vn', status: 'ocr-required', extractionMethod: 'pdf-text', sourceType: 'asset', text: '', pages: [], pageCount: 1 },
        { documentId: 'pdf-2', sourceUrl: 'https://ir.bluemarq.com/skipped.pdf', language: 'vn', status: 'ocr-required', extractionMethod: 'pdf-text', sourceType: 'asset', text: '', pages: [], pageCount: 1 },
      ];
      await writeFile(join(extraction, 'extracted-documents.jsonl'), records.map((record) => JSON.stringify(record)).join('\n') + '\n', 'utf8');
      await writeFile(join(curated, 'selected-assets.jsonl'), `${JSON.stringify({ assetUrl: records[0].sourceUrl, languages: ['vn'], sourcePageUrls: [] })}\n`, 'utf8');
      await writeFile(join(assets, 'hash-selected.pdf'), 'pdf', 'utf8');
      const report = await runOcrBatch({
        extractionDirectory: extraction, curatedDirectory: curated, assetDirectory: assets, outputDirectory: output,
        sourceUrls: new Set([records[0].sourceUrl]),
        extractor: { extract: async () => ({ documentId: 'pdf-1', sourceUrl: records[0].sourceUrl, language: 'vn', status: 'extracted', extractionMethod: 'pdf-ocr', text: 'selected', pages: [{ pageNumber: 1, text: 'selected' }], pageCount: 1, contentHash: 'hash', warnings: [] }) },
      });
      const outputRecords = (await readFile(join(output, 'extracted-documents.jsonl'), 'utf8')).trim().split(/\r?\n/).map((line) => JSON.parse(line));
      expect(report.ocrCandidates).toBe(1);
      expect(outputRecords.find((record) => record.documentId === 'pdf-1').status).toBe('extracted');
      expect(outputRecords.find((record) => record.documentId === 'pdf-2').status).toBe('ocr-required');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
