import { describe, expect, it } from 'vitest';
import { CorpusCurator } from '../src/curation/corpus-curator.js';

describe('CorpusCurator', () => {
  it('selects same-host detail pages and high-priority IR content', () => {
    const result = new CorpusCurator().curate({
      pages: [{ url: 'https://ir.bluemarq.com/bao-cao-tai-chinh-hop-nhat-quy-iii-nam-2026', title: 'Báo cáo tài chính hợp nhất Quý III năm 2026', language: 'vn', text: 'Kết quả kinh doanh', assetUrls: [], externalLinks: [] }],
      assets: [],
    });

    expect(result.pages).toHaveLength(1);
    expect(result.pages[0].priority).toBe('primary');
    expect(result.pages[0].trainingEligible).toBe(true);
  });

  it('excludes external, search, pagination, and non-text assets', () => {
    const result = new CorpusCurator().curate({
      pages: [
        { url: 'https://other.example/source', title: 'External', language: 'en', text: '', assetUrls: [], externalLinks: [] },
        { url: 'https://ir.bluemarq.com/tim-kiem?search_word=bao&page=2', title: 'Search', language: 'vn', text: '', assetUrls: [], externalLinks: [] },
      ],
      assets: [
        { pageUrl: 'https://ir.bluemarq.com/', assetUrl: 'https://ir.bluemarq.com/uploads/logo.png' },
        { pageUrl: 'https://ir.bluemarq.com/', assetUrl: 'https://other.example/report.pdf' },
      ],
    });

    expect(result.pages).toHaveLength(0);
    expect(result.assets).toHaveLength(0);
    expect(result.excluded.map((item) => item.reason)).toEqual(expect.arrayContaining([
      'external-host', 'utility-or-search-page', 'non-text-asset',
    ]));
  });

  it('flags sensitive disclosures and deduplicates assets while retaining all source pages', () => {
    const result = new CorpusCurator().curate({
      pages: [{ url: 'https://ir.bluemarq.com/thong-bao-giao-dich-co-phieu-cua-nguoi-noi-bo', title: 'Giao dịch cổ phiếu của người nội bộ', language: 'vn', text: 'Số điện thoại và chữ ký', assetUrls: [], externalLinks: [] }],
      assets: [
        { pageUrl: 'https://ir.bluemarq.com/thong-bao-giao-dich-co-phieu-cua-nguoi-noi-bo', assetUrl: 'https://ir.bluemarq.com/uploads/topics/report.pdf' },
        { pageUrl: 'https://ir.bluemarq.com/en/internal-trade', assetUrl: 'https://ir.bluemarq.com/uploads/topics/report.pdf' },
      ],
    });

    expect(result.pages[0].trainingEligible).toBe(false);
    expect(result.pages[0].requiresReview).toBe(true);
    expect(result.assets).toHaveLength(1);
    expect(result.assets[0].sourcePageUrls).toHaveLength(2);
    expect(result.assets[0].trainingEligible).toBe(false);
  });

  it('does not flag repeated corporate footer contact text as personal data', () => {
    const result = new CorpusCurator().curate({
      pages: [{ url: 'https://ir.bluemarq.com/thong-tin-tai-chinh', title: 'Thông tin tài chính', language: 'vn', text: 'Liên hệ ir@bluemarq.com Điện thoại 02812345678', assetUrls: [], externalLinks: [] }],
      assets: [],
    });

    expect(result.pages[0].sensitivityFlags).toEqual([]);
    expect(result.pages[0].trainingEligible).toBe(true);
  });
});
