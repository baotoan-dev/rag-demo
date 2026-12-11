export interface SitePageRecord {
  url: string;
  canonicalUrl?: string;
  title: string;
  language?: string;
  text: string;
  internalLinks: string[];
  externalLinks: string[];
  assetUrls: string[];
}

const ASSET_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.zip',
  '.jpg', '.jpeg', '.png', '.gif', '.svg', '.webp', '.ico', '.mp4', '.webm',
  '.css', '.js', '.woff', '.woff2', '.ttf',
]);

export class SitePageParser {
  constructor(private readonly allowedHost: string) {}

  parse(html: string, pageUrl: URL): SitePageRecord {
    const $ = cheerio.load(html);
    const canonical = $('link[rel="canonical"]').attr('href');
    const internalLinks = new Set<string>();
    const externalLinks = new Set<string>();
    const assetUrls = new Set<string>();

    $('script,style,noscript').remove();
    $('a[href],link[href],img[src],source[src],video[src]').each((_, element) => {
      if (element.tagName === 'link' && ($(element).attr('rel') || '').toLowerCase() === 'canonical') return;
      const raw = $(element).attr('href') ?? $(element).attr('src');
      if (!raw || /^(javascript:|mailto:|tel:|data:|#)/i.test(raw)) return;
      let url: URL;
      try {
        url = new URL(raw, pageUrl);
      } catch {
        return;
      }
      url.hash = '';
      const href = url.href;
      if (url.host !== this.allowedHost) {
        if (url.protocol === 'http:' || url.protocol === 'https:') externalLinks.add(href);
        return;
      }
      if (this.isAsset(url, element.tagName)) assetUrls.add(href);
      else internalLinks.add(href);
    });

    return {
      url: pageUrl.href,
      canonicalUrl: canonical ? new URL(canonical, pageUrl).href : undefined,
      title: $('title').first().text().replace(/\s+/g, ' ').trim(),
      language: $('html').attr('lang') || undefined,
      text: $('body').text().replace(/\s+/g, ' ').trim(),
      internalLinks: [...internalLinks].sort(),
      externalLinks: [...externalLinks].sort(),
      assetUrls: [...assetUrls].sort(),
    };
  }

  private isAsset(url: URL, tagName: string): boolean {
    if (url.pathname.startsWith('/uploads/')) return true;
    if (tagName === 'IMG' || tagName === 'SOURCE' || tagName === 'VIDEO' || tagName === 'LINK') return true;
    const pathname = url.pathname.toLowerCase();
    return [...ASSET_EXTENSIONS].some((extension) => pathname.endsWith(extension));
  }
}
import * as cheerio from 'cheerio';

