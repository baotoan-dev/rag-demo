import type {
  AssetInput,
  CurationInput,
  CurationReport,
  ExcludedItem,
  SelectedAsset,
  SelectedPage,
  SitePageInput,
} from './curation.types.js';

const AUTHORITATIVE_HOST = 'ir.bluemarq.com';
const TEXT_EXTENSIONS = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.rtf']);
const UTILITY_PATHS = ['/tim-kiem', '/en/search', '/subscribe', '/robots.txt', '/sitemap.xml'];
const PRIMARY_TERMS = [
  'cong-bo-thong-tin', 'information-disclosure', 'thong-tin-tai-chinh', 'financial-information',
  'bao-cao-tai-chinh', 'financial-report', 'bctc', 'bao-cao-thuong-nien', 'annual-report',
  'nghi-quyet', 'resolution', 'dai-hoi-co-dong', 'shareholder-meeting', 'quan-tri', 'governance',
];
const SECONDARY_TERMS = ['su-kien', 'events', 'tin-tuc', 'news', 'ban-lanh-dao', 'leadership', 'xep-hang', 'rating'];
const SENSITIVE_TERMS: Array<[string, string]> = [
  ['người nội bộ', 'internal-person'],
  ['internal-person', 'internal-person'],
  ['cổ đông lớn', 'major-shareholder'],
  ['major-shareholder', 'major-shareholder'],
  ['cccd', 'national-id'],
  ['cmnd', 'national-id'],
  ['chữ ký', 'signature'],
  ['signature', 'signature'],
];

export class CorpusCurator {
  curate(input: CurationInput): CurationReport {
    const excluded: ExcludedItem[] = [];
    const pages: SelectedPage[] = [];

    for (const page of input.pages) {
      const selected = this.classifyPage(page, excluded);
      if (selected) pages.push(selected);
    }

    const pageByUrl = new Map(input.pages.map((page) => [normalizeUrl(page.url), page]));
    const assetsByUrl = new Map<string, AssetInput[]>();
    for (const asset of input.assets) {
      const normalized = normalizeUrl(asset.assetUrl);
      const list = assetsByUrl.get(normalized) ?? [];
      list.push(asset);
      assetsByUrl.set(normalized, list);
    }

    const assets: SelectedAsset[] = [];
    for (const [assetUrl, references] of assetsByUrl) {
      const result = this.classifyAsset(assetUrl, references, pageByUrl, excluded);
      if (result) assets.push(result);
    }

    return {
      pages: pages.sort((a, b) => a.url.localeCompare(b.url)),
      assets: assets.sort((a, b) => a.assetUrl.localeCompare(b.assetUrl)),
      excluded: excluded.sort((a, b) => `${a.kind}:${a.url}`.localeCompare(`${b.kind}:${b.url}`)),
      counts: countItems(pages, assets, excluded),
    };
  }

  private classifyPage(page: SitePageInput, excluded: ExcludedItem[]): SelectedPage | undefined {
    const url = normalizeUrl(page.url);
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    if (parsed.host !== AUTHORITATIVE_HOST) {
      excluded.push({ kind: 'page', url, reason: 'external-host' });
      return undefined;
    }
    if (isUtility(path, parsed)) {
      excluded.push({ kind: 'page', url, reason: 'utility-or-search-page' });
      return undefined;
    }
    if (isBinaryPath(path)) {
      excluded.push({ kind: 'page', url, reason: 'binary-asset-url' });
      return undefined;
    }

    const combined = `${path} ${page.title} ${page.text ?? ''}`.toLowerCase();
    const sensitivityFlags = detectSensitivity(combined);
    const priority = PRIMARY_TERMS.some((term) => combined.includes(term))
      ? 'primary'
      : SECONDARY_TERMS.some((term) => combined.includes(term)) ? 'secondary' : 'context';
    const role = path === '/' || path.split('/').length <= 2 ? 'context' : 'detail';
    const requiresReview = sensitivityFlags.length > 0;
    return {
      url,
      canonicalUrl: page.canonicalUrl ? normalizeUrl(page.canonicalUrl) : undefined,
      title: page.title,
      language: page.language?.toLowerCase().startsWith('en') || path.startsWith('/en/') ? 'en' : 'vn',
      role,
      priority,
      trainingEligible: !requiresReview,
      requiresReview,
      sensitivityFlags,
      crawledAt: page.crawledAt,
      rawHtmlPath: page.rawHtml,
    };
  }

  private classifyAsset(
    assetUrl: string,
    references: AssetInput[],
    pageByUrl: Map<string, SitePageInput>,
    excluded: ExcludedItem[],
  ): SelectedAsset | undefined {
    const parsed = new URL(assetUrl);
    if (parsed.host !== AUTHORITATIVE_HOST) {
      excluded.push({ kind: 'asset', url: assetUrl, reason: 'external-host' });
      return undefined;
    }
    const extension = extensionOf(parsed.pathname);
    if (!TEXT_EXTENSIONS.has(extension)) {
      excluded.push({ kind: 'asset', url: assetUrl, reason: 'non-text-asset' });
      return undefined;
    }
    const sourcePageUrls = [...new Set(references.map((reference) => normalizeUrl(reference.pageUrl)))].sort();
    const sourceText = sourcePageUrls.map((url) => {
      const page = pageByUrl.get(url);
      return `${url} ${page?.title ?? ''} ${page?.text ?? ''}`;
    }).join(' ').toLowerCase();
    const sensitivityFlags = detectSensitivity(`${assetUrl} ${sourceText}`);
    const languages = [...new Set(sourcePageUrls.map((url) => {
      const page = pageByUrl.get(url);
      return page?.language?.toLowerCase().startsWith('en') || new URL(url).pathname.startsWith('/en/') ? 'en' : 'vn';
    }))].sort();
    const requiresReview = sensitivityFlags.length > 0;
    return {
      assetUrl,
      extension,
      sourcePageUrls,
      languages,
      trainingEligible: !requiresReview,
      requiresReview,
      sensitivityFlags,
    };
  }
}

function normalizeUrl(value: string): string {
  const url = new URL(value);
  url.hash = '';
  return url.href;
}

function isUtility(path: string, url: URL): boolean {
  return UTILITY_PATHS.some((utilityPath) => path === utilityPath || path.startsWith(`${utilityPath}/`)) || url.searchParams.has('page');
}

function isBinaryPath(path: string): boolean {
  return path.startsWith('/uploads/') || Boolean(extensionOf(path));
}

function extensionOf(path: string): string {
  const last = path.split('/').pop() ?? '';
  const index = last.lastIndexOf('.');
  return index === -1 ? '' : last.slice(index).toLowerCase();
}

function detectSensitivity(value: string): string[] {
  return [...new Set(SENSITIVE_TERMS.filter(([term]) => value.includes(term)).map(([, flag]) => flag))].sort();
}

function countItems(pages: SelectedPage[], assets: SelectedAsset[], excluded: ExcludedItem[]): Record<string, number> {
  const counts: Record<string, number> = {
    selectedPages: pages.length,
    selectedAssets: assets.length,
    excluded: excluded.length,
    pagesRequiresReview: pages.filter((item) => item.requiresReview).length,
    assetsRequiresReview: assets.filter((item) => item.requiresReview).length,
    pagesTrainingEligible: pages.filter((item) => item.trainingEligible).length,
    assetsTrainingEligible: assets.filter((item) => item.trainingEligible).length,
  };
  for (const page of pages) counts[`pagePriority:${page.priority}`] = (counts[`pagePriority:${page.priority}`] ?? 0) + 1;
  for (const asset of assets) counts[`assetExtension:${asset.extension}`] = (counts[`assetExtension:${asset.extension}`] ?? 0) + 1;
  for (const item of excluded) counts[`excluded:${item.reason}`] = (counts[`excluded:${item.reason}`] ?? 0) + 1;
  return counts;
}
