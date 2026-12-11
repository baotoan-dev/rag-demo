import { describe, expect, it } from 'vitest';
import { extractAuthoritativeLeadershipAnswer, extractFinancialAnswer, rankRetrievedMatches } from '../src/rag/local-rag.js';
import type { VectorSearchResult } from '../src/rag/vector-store.port.js';

function match(sourceUrl: string, text: string, score: number): VectorSearchResult {
  return { chunkId: sourceUrl, documentId: sourceUrl, text, sourceUrl, pageNumber: 1, language: 'vn', score };
}

describe('local RAG quality guards', () => {
  it('ranks the current leadership page above a higher-scoring historical report', () => {
    const ranked = rankRetrievedMatches('tong giam doc la ai', [
      match('https://ir.bluemarq.com/uploads/topics/old.pdf', 'Tong Giam doc nam 2021 Ong Luong Tri Thin', 0.8),
      match('https://ir.bluemarq.com/ban-lanh-dao', 'Ban Lanh Dao Tong Giam doc Ong Nguyen Truong Son', 0.5),
    ]);
    expect(ranked[0].sourceUrl).toBe('https://ir.bluemarq.com/ban-lanh-dao');
  });

  it('extracts the current CEO from the authoritative leadership chunk', () => {
    const answer = extractAuthoritativeLeadershipAnswer('tong giam doc la ai', [
      match('https://ir.bluemarq.com/ban-lanh-dao', 'BAN DIEU HANH \u00d4ng Nguyen Truong Son T\u1ed5ng Gi\u00e1m \u0111\u1ed1c', 0.5),
    ]);
    expect(answer).toContain('Nguyen Truong Son');
    expect(answer).toContain('ban-lanh-dao');
  });

  it('uses consolidated Q3 figures instead of confusing standalone comparative columns', () => {
    const answer = extractFinancialAnswer('ket qua kinh doanh quy 3 nam 2025 gom doanh thu va loi nhuan sau thue bao nhieu?', [
      match('https://ir.bluemarq.com/uploads/topics/20251030-dxg-bctc-rieng-q3-2025.pdf', 'Tổng doanh thu Quý III năm 2025 3.527.423.295 Quý III năm 2024 74.065.744.027', 0.9),
      match('https://ir.bluemarq.com/uploads/topics/20251030-dxg-bctc-hn-q3-2025.pdf', '28. DOANH THU Từ 01/07/2025 đến 30/09/2025 Tổng doanh thu 1.068.288.616.852', 0.7),
      match('https://ir.bluemarq.com/uploads/topics/20251030-dxg-giai-trinh-chenh-lech-lnst-q3-2025.pdf', 'Lợi nhuận sau thuế thu nhập doanh nghiệp (BCTC hợp nhất) 163.597.341.433 73.112.135.546', 0.6),
    ]);
    expect(answer).toContain('1.068.288.616.852');
    expect(answer).toContain('163.597.341.433');
    expect(answer).not.toContain('74.065.744.027');
  });
});
