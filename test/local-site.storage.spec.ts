import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalSiteStorage } from '../src/site/local-site.storage.js';

describe('LocalSiteStorage', () => {
  it('stores page metadata, raw HTML, related links, and asset references', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-site-'));
    try {
      const storage = new LocalSiteStorage(root);
      const page = {
        url: 'https://ir.bluemarq.com/',
        title: 'Home',
        text: 'Home text',
        internalLinks: [],
        externalLinks: [],
        assetUrls: [],
      };
      await storage.savePage(page, '<html>Home</html>');
      await storage.saveRelatedLink(page.url, 'https://bluemarq.com');
      await storage.saveAssetReference(page.url, 'https://ir.bluemarq.com/uploads/logo.png');

      expect((await readFile(join(root, 'pages.jsonl'), 'utf8'))).toContain('"title":"Home"');
      expect((await readFile(join(root, 'related-links.jsonl'), 'utf8'))).toContain('https://bluemarq.com');
      expect((await readFile(join(root, 'asset-manifest.jsonl'), 'utf8'))).toContain('logo.png');
      expect((await storage.listRawHtml()).length).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
