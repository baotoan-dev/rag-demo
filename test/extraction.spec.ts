import { describe, expect, it } from 'vitest';
import { HtmlTextExtractor, PdfTextExtractor } from '../src/extraction/extractors.js';
import { inferLanguageStatus } from '../src/extraction/language-detection.js';

describe('HtmlTextExtractor', () => {
  it('keeps main content and removes repeated page chrome', async () => {
    const result = await new HtmlTextExtractor().extract(`
      <html><head><title>Report</title></head><body>
        <header>Company menu</header><nav>Home | Reports</nav>
        <main><h1>Quarterly results</h1><p>Revenue increased.</p></main>
        <footer>Copyright and contact</footer>
      </body></html>`, { sourceUrl: 'https://ir.bluemarq.com/report', language: 'en' });

    expect(result.status).toBe('extracted');
    expect(result.extractionMethod).toBe('html');
    expect(result.text).toContain('Quarterly results');
    expect(result.text).not.toContain('Company menu');
    expect(result.text).not.toContain('Copyright');
    expect(result.contentHash).toHaveLength(64);
  });
});

describe('PdfTextExtractor', () => {
  it('returns page-level text and provenance from a PDF engine', async () => {
    const extractor = new PdfTextExtractor({
      extract: async () => ({
        pages: [{ pageNumber: 1, text: 'Page one financial result' }, { pageNumber: 2, text: 'Page two notes' }],
      }),
    });

    const result = await extractor.extract(Buffer.from('%PDF'), { sourceUrl: 'https://ir.bluemarq.com/report.pdf', language: 'en' });

    expect(result.status).toBe('extracted');
    expect(result.pageCount).toBe(2);
    expect(result.pages[1]).toEqual({ pageNumber: 2, text: 'Page two notes' });
    expect(result.extractionMethod).toBe('pdf-text');
  });

  it('marks an empty PDF text result as requiring OCR', async () => {
    const extractor = new PdfTextExtractor({ extract: async () => ({ pages: [{ pageNumber: 1, text: '' }] }) });
    const result = await extractor.extract(Buffer.from('%PDF'), { sourceUrl: 'https://ir.bluemarq.com/scan.pdf', language: 'vn' });

    expect(result.status).toBe('ocr-required');
    expect(result.warnings).toContain('no-extractable-text');
  });
});

describe('language detection', () => {
  it('does not treat mirrored Vietnamese and English source links as bilingual content', () => {
    expect(inferLanguageStatus('Báo cáo tài chính của công ty trong năm 2024', ['vn', 'en'])).toBe('single');
  });

  it('flags text with substantial Vietnamese and English signals for review', () => {
    expect(inferLanguageStatus('Báo cáo tài chính của công ty trong năm 2024. The annual report presents financial information for shareholders and the board.', ['vn', 'en'])).toBe('mixed-needs-review');
  });
});
