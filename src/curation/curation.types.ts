export interface SitePageInput {
  url: string;
  canonicalUrl?: string;
  title: string;
  language?: string;
  text?: string;
  assetUrls?: string[];
  externalLinks?: string[];
  rawHtml?: string;
  crawledAt?: string;
}

export interface AssetInput {
  pageUrl: string;
  assetUrl: string;
  crawledAt?: string;
}

export interface SelectedPage {
  url: string;
  canonicalUrl?: string;
  title: string;
  language: string;
  role: 'detail' | 'index' | 'context';
  priority: 'primary' | 'secondary' | 'context' | 'index';
  trainingEligible: boolean;
  requiresReview: boolean;
  sensitivityFlags: string[];
  crawledAt?: string;
  rawHtmlPath?: string;
}

export interface SelectedAsset {
  assetUrl: string;
  extension: string;
  sourcePageUrls: string[];
  languages: string[];
  trainingEligible: boolean;
  requiresReview: boolean;
  sensitivityFlags: string[];
}

export interface ExcludedItem {
  kind: 'page' | 'asset';
  url: string;
  reason: string;
}

export interface CurationInput {
  pages: SitePageInput[];
  assets: AssetInput[];
}

export interface CurationReport {
  pages: SelectedPage[];
  assets: SelectedAsset[];
  excluded: ExcludedItem[];
  counts: Record<string, number>;
}
