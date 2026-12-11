export type SourceKind = 'kinhdoanh' | 'bctc' | 'dhcd' | 'quantri' | 'batthuong' | 'dieule';

export interface ParseFragmentInput {
  html: string;
  sourceKind: SourceKind;
  lang: 'vn' | 'en';
  year: number;
}

export interface ParsedDocument {
  title: string;
  detailUrl?: string;
  fileUrls: string[];
  category: SourceKind;
  reportType?: string;
  year: number;
  quarter?: string;
  sourceDate?: string;
  language: 'vn' | 'en';
  rawMetadata: Record<string, string>;
}
