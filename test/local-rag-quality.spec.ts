import { describe, expect, it } from 'vitest';
import { extractAuthoritativeLeadershipAnswer, rankRetrievedMatches } from '../src/rag/local-rag.js';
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
});
