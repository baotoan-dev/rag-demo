import { describe, expect, it, vi } from 'vitest';
import { BlumarqSource, SourceKind } from '../src/source/bluemarq-source.js';

describe('BlumarqSource', () => {
  it('builds the public fragment endpoint for a source kind, language, and year', () => {
    const source = new BlumarqSource({ fetch: vi.fn() as typeof fetch });
    expect(source.fragmentUrl('bctc' as SourceKind, 'vn', 2026).href)
      .toBe('https://ir.bluemarq.com/cbtt/bctc/vn/2026');
  });

  it('fetches and returns a fragment body', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<tr><td>report</td></tr>', { status: 200 }),
    );
    const source = new BlumarqSource({ fetch: fetcher });
    const result = await source.fetchFragment('bctc', 'vn', 2026);

    expect(result).toBe('<tr><td>report</td></tr>');
    expect(fetcher).toHaveBeenCalledWith(
      'https://ir.bluemarq.com/cbtt/bctc/vn/2026',
      expect.objectContaining({ headers: expect.objectContaining({ 'user-agent': expect.any(String) }) }),
    );
  });

  it('does not retry a non-retryable 404 response', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('not found', { status: 404 }));
    const source = new BlumarqSource({ fetch: fetcher });

    await expect(source.fetchFragment('bctc', 'vn', 2026)).rejects.toThrow('HTTP 404');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('passes a bounded abort signal to every source request', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response('ok', { status: 200 });
    });
    const source = new BlumarqSource({ fetch: fetcher, requestTimeoutMs: 1000 });
    await expect(source.fetchFragment('bctc', 'vn', 2026)).resolves.toBe('ok');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('passes conditional validators and accepts HTTP 304 for page refreshes', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 304 }));
    const source = new BlumarqSource({ fetch: fetcher });

    const response = await source.fetchPageResponse('https://ir.bluemarq.com/investors', {
      'if-none-match': '"etag-1"',
      'if-modified-since': 'Wed, 10 Dec 2026 10:00:00 GMT',
    });

    expect(response.status).toBe(304);
    expect(fetcher).toHaveBeenCalledWith(
      'https://ir.bluemarq.com/investors',
      expect.objectContaining({
        headers: expect.objectContaining({
          'if-none-match': '"etag-1"',
          'if-modified-since': 'Wed, 10 Dec 2026 10:00:00 GMT',
        }),
      }),
    );
  });
});
