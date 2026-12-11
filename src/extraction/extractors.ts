import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';
import { PDFParse } from 'pdf-parse';
import type { ExtractedDocument, ExtractedPage, ExtractionInput } from './extraction.types.js';

export interface PdfPageText {
  pageNumber: number;
  text: string;
}

export interface PdfEngine {
  extract(data: Uint8Array): Promise<{ pages: PdfPageText[] }>;
}

export class HtmlTextExtractor {
  async extract(html: string, input: ExtractionInput): Promise<ExtractedDocument> {
    const $ = cheerio.load(html);
    $('script,style,noscript,nav,header,footer,form,[role="navigation"],.breadcrumb,.cookie,.cookies').remove();
    const content = $('main,article,[role="main"]').first().length > 0 ? $('main,article,[role="main"]').first() : $('body');
    const text = normalizeText(content.text());
    return createResult({ ...input, documentId: input.documentId ?? hash(input.sourceUrl) }, 'html', [{ pageNumber: 1, text }], text ? 'extracted' : 'extraction-failed', text ? [] : ['empty-html-content']);
  }
}

export class PdfTextExtractor {
  private readonly engine: PdfEngine;

  constructor(engine?: PdfEngine) {
    this.engine = engine ?? new PdfParseEngine();
  }

  async extract(data: Uint8Array, input: ExtractionInput): Promise<ExtractedDocument> {
    try {
      const result = await this.engine.extract(data);
      const pages = result.pages.map((page) => ({ pageNumber: page.pageNumber, text: normalizeText(page.text) }));
      const text = normalizeText(pages.map((page) => page.text).join('\n\n'));
      return createResult({ ...input, documentId: input.documentId ?? hash(input.sourceUrl) }, 'pdf-text', pages, text ? 'extracted' : 'ocr-required', text ? [] : ['no-extractable-text']);
    } catch (error) {
      return createResult({ ...input, documentId: input.documentId ?? hash(input.sourceUrl) }, 'pdf-text', [], 'extraction-failed', [error instanceof Error ? error.message : String(error)]);
    }
  }
}

class PdfParseEngine implements PdfEngine {
  async extract(data: Uint8Array): Promise<{ pages: PdfPageText[] }> {
    const parser = new PDFParse({ data });
    try {
      const result = await parser.getText();
      return { pages: result.pages.map((page) => ({ pageNumber: page.num, text: page.text })) };
    } finally {
      await parser.destroy();
    }
  }
}

function createResult(input: ExtractionInput, method: 'html' | 'pdf-text', pages: ExtractedPage[], status: ExtractedDocument['status'], warnings: string[]): ExtractedDocument {
  const text = normalizeText(pages.map((page) => page.text).join('\n\n'));
  return {
    documentId: input.documentId ?? hash(input.sourceUrl),
    sourceUrl: input.sourceUrl,
    language: input.language,
    title: input.title,
    status,
    extractionMethod: method,
    pageCount: pages.length,
    pages,
    text,
    contentHash: hash(text),
    warnings,
  };
}

function normalizeText(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
