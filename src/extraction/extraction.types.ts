export type ExtractionStatus = 'extracted' | 'ocr-required' | 'extraction-failed';

export interface ExtractionInput {
  sourceUrl: string;
  language: 'vn' | 'en';
  documentId?: string;
  title?: string;
}

export interface ExtractedPage {
  pageNumber: number;
  text: string;
}

export interface ExtractedDocument {
  documentId: string;
  sourceUrl: string;
  language: 'vn' | 'en';
  title?: string;
  status: ExtractionStatus;
  extractionMethod: 'html' | 'pdf-text' | 'pdf-ocr';
  pageCount: number;
  pages: ExtractedPage[];
  text: string;
  contentHash: string;
  warnings: string[];
  sourceType?: 'html' | 'asset';
  sourcePageUrls?: string[];
  sourceLanguages?: Array<'vn' | 'en'>;
  languageStatus?: 'single' | 'mixed-needs-review';
}
