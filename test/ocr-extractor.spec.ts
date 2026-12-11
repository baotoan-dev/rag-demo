import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OcrPdfExtractor } from '../src/extraction/ocr-extractor.js';

describe('OCR PDF extractor', () => {
  it('renders pages and returns OCR text with provenance metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-ocr-'));
    try {
      const pdf = join(root, 'scan.pdf');
      await writeFile(pdf, 'pdf-fixture', 'utf8');
      const runner = async (command: string, args: string[]) => {
        if (command === 'pdftoppm') {
          await writeFile(`${args[args.length - 1]}-1.png`, 'image-fixture', 'utf8');
          return { stdout: '', stderr: '' };
        }
        return { stdout: 'Doanh thu OCR năm 2025', stderr: '' };
      };
      const result = await new OcrPdfExtractor(runner, 'pdftoppm', 'tesseract').extract(pdf, {
        sourceUrl: 'https://ir.bluemarq.com/report.pdf', language: 'vn', documentId: 'doc-1',
      });
      expect(result.status).toBe('extracted');
      expect(result.extractionMethod).toBe('pdf-ocr');
      expect(result.pages[0].text).toContain('Doanh thu OCR');
      expect(result.warnings).toContain('ocr:tesseract:v5');
      expect(await readFile(pdf, 'utf8')).toBe('pdf-fixture');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
