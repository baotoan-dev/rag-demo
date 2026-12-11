import { SourceFragmentParser } from '../parser/source-fragment.parser.js';
import type { ParsedDocument, SourceKind } from '../parser/parser.types.js';
import { UrlNormalizer } from '../source/url-normalizer.js';

export interface CrawlSource {
  fetchFragment(kind: SourceKind, lang: 'vn' | 'en', year: number): Promise<string>;
  download(url: string): Promise<Response>;
}

export interface CrawlStorage {
  saveRecords(records: ParsedDocument[], target: CrawlTarget): Promise<void>;
  saveAsset(url: string, response: Response, target: CrawlTarget): Promise<void>;
}

export interface CrawlTarget {
  kind: SourceKind;
  lang: 'vn' | 'en';
  year: number;
}

export interface CrawlInput {
  years: number[];
  languages: Array<'vn' | 'en'>;
  kinds: SourceKind[];
  downloadLimit?: number;
}

export interface CrawlSummary {
  targets: number;
  succeededTargets: number;
  failedTargets: number;
  records: number;
  assets: number;
  errors: Array<{ target: CrawlTarget; message: string }>;
}

export class CrawlService {
  private readonly parser = new SourceFragmentParser();

  constructor(
    private readonly source: CrawlSource,
    private readonly storage: CrawlStorage,
  ) {}

  async crawl(input: CrawlInput): Promise<CrawlSummary> {
    const targets = input.kinds.flatMap((kind) => input.languages.flatMap((lang) => input.years.map((year) => ({ kind, lang, year }))));
    const summary: CrawlSummary = {
      targets: targets.length,
      succeededTargets: 0,
      failedTargets: 0,
      records: 0,
      assets: 0,
      errors: [],
    };

    for (const target of targets) {
      try {
        const html = await this.source.fetchFragment(target.kind, target.lang, target.year);
        const records = this.parser.parse({ html, sourceKind: target.kind, lang: target.lang, year: target.year });
        await this.storage.saveRecords(records, target);
        summary.records += records.length;

        const fileUrls = [...new Set(records.flatMap((record) => record.fileUrls))]
          .slice(0, input.downloadLimit ?? Number.POSITIVE_INFINITY)
          .map((url) => UrlNormalizer.canonicalize(url, new URL('https://ir.bluemarq.com')).href);
        for (const fileUrl of fileUrls) {
          const response = await this.source.download(fileUrl);
          if (!response.ok) throw new Error(`Document download failed with HTTP ${response.status}: ${fileUrl}`);
          await this.storage.saveAsset(fileUrl, response, target);
          summary.assets += 1;
        }
        summary.succeededTargets += 1;
      } catch (error) {
        summary.failedTargets += 1;
        summary.errors.push({ target, message: error instanceof Error ? error.message : String(error) });
      }
    }

    return summary;
  }
}
