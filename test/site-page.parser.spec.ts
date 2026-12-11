import { describe, expect, it } from 'vitest';
import { SitePageParser } from '../src/site/site-page.parser.js';

describe('SitePageParser', () => {
  it('extracts page metadata, internal links, related links, and same-host assets', () => {
    const result = new SitePageParser('ir.bluemarq.com').parse(`
      <html lang="vn"><head>
        <title>Công bố thông tin</title>
        <link rel="canonical" href="https://ir.bluemarq.com/cong-bo-thong-tin">
      </head><body>
        <main><h1>Thông tin</h1><a href="/chi-tiet">Chi tiết</a>
        <a href="https://other.example/report">Related</a>
        <a href="/uploads/topics/report.pdf">PDF</a>
        <img src="/uploads/topics/cover.jpg"><script>ignore()</script></main>
      </body></html>` , new URL('https://ir.bluemarq.com/'));

    expect(result.title).toBe('Công bố thông tin');
    expect(result.language).toBe('vn');
    expect(result.text).toContain('Thông tin');
    expect(result.text).not.toContain('ignore');
    expect(result.internalLinks).toEqual(['https://ir.bluemarq.com/chi-tiet']);
    expect(result.externalLinks).toEqual(['https://other.example/report']);
    expect(result.assetUrls).toEqual([
      'https://ir.bluemarq.com/uploads/topics/cover.jpg',
      'https://ir.bluemarq.com/uploads/topics/report.pdf',
    ]);
  });
});
