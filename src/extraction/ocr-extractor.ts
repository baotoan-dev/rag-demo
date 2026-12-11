import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import type { ExtractedDocument, ExtractionInput } from './extraction.types.js';

export interface OcrCommandRunner {
  (command: string, args: string[]): Promise<{ stdout: string; stderr: string }>;
}

const execFileAsync = promisify(execFile);

export class OcrPdfExtractor {
  constructor(
    private readonly runner: OcrCommandRunner = defaultRunner,
    private readonly pdfToPpmPath = process.env.PDFTOPPM_PATH ?? 'pdftoppm',
    private readonly tesseractPath = process.env.TESSERACT_PATH ?? 'tesseract',
  ) {}

  async extract(filePath: string, input: ExtractionInput): Promise<ExtractedDocument> {
    const workDirectory = await mkdtemp(join(tmpdir(), 'ir-crawl-ocr-'));
    try {
      const prefix = join(workDirectory, 'page');
      await this.runner(this.pdfToPpmPath, ['-png', '-r', '200', filePath, prefix]);
      const images = (await readdir(workDirectory)).filter((file) => file.endsWith('.png')).sort(naturalSort);
      const pages = [];
      const language = input.language === 'vn' ? 'vie+eng' : 'eng';
      for (let index = 0; index < images.length; index += 1) {
        const imagePath = join(workDirectory, images[index]);
        const result = await this.runner(this.tesseractPath, [imagePath, 'stdout', '-l', language, '--psm', '3']);
        const text = normalizeText(result.stdout);
        if (text) pages.push({ pageNumber: index + 1, text });
      }
      const text = normalizeText(pages.map((page) => page.text).join('\n\n'));
      return {
        documentId: input.documentId ?? hash(input.sourceUrl), sourceUrl: input.sourceUrl, language: input.language, title: input.title,
        status: text ? 'extracted' : 'extraction-failed', extractionMethod: 'pdf-ocr', pageCount: pages.length,
        pages, text, contentHash: hash(text), warnings: text ? ['ocr:tesseract:v5'] : ['ocr-empty-output'],
      };
    } catch (error) {
      return {
        documentId: input.documentId ?? hash(input.sourceUrl), sourceUrl: input.sourceUrl, language: input.language, title: input.title,
        status: 'extraction-failed', extractionMethod: 'pdf-ocr', pageCount: 0, pages: [], text: '', contentHash: hash(''),
        warnings: [`ocr-failed:${error instanceof Error ? error.message : String(error)}`],
      };
    } finally {
      await rm(workDirectory, { recursive: true, force: true });
    }
  }
}

async function defaultRunner(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  const result = await execFileAsync(command, args, { maxBuffer: 10 * 1024 * 1024 });
  return { stdout: result.stdout, stderr: result.stderr };
}

function naturalSort(left: string, right: string): number {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' });
}

function normalizeText(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
