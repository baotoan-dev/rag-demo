import { describe, expect, it } from 'vitest';
import { UrlNormalizer } from '../src/source/url-normalizer.js';

describe('UrlNormalizer', () => {
  it('resolves relative URLs and keeps spaces encoded in the resource path', () => {
    const result = UrlNormalizer.canonicalize('/uploads/topics/file name.pdf', new URL('https://ir.bluemarq.com'));
    expect(result.href).toBe('https://ir.bluemarq.com/uploads/topics/file%20name.pdf');
  });

  it('removes tracking parameters but preserves resource parameters', () => {
    const result = UrlNormalizer.canonicalize(
      'https://ir.bluemarq.com/doc.pdf?utm_source=x&download=1',
      new URL('https://ir.bluemarq.com'),
    );
    expect(result.href).toBe('https://ir.bluemarq.com/doc.pdf?download=1');
  });
});
