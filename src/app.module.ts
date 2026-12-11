import { Module } from '@nestjs/common';
import { CrawlService } from './crawl/crawl.service.js';
import { BlumarqSource } from './source/bluemarq-source.js';
import { LocalCrawlStorage } from './storage/local-crawl.storage.js';
import { LocalSiteStorage } from './site/local-site.storage.js';
import { SiteCrawler } from './site/site-crawler.js';
import { SiteAssetDownloader } from './site/site-asset-downloader.js';

export const CRAWL_SERVICE = Symbol('CRAWL_SERVICE');
export const SITE_CRAWL_SERVICE = Symbol('SITE_CRAWL_SERVICE');
export const SITE_ASSET_SERVICE = Symbol('SITE_ASSET_SERVICE');

@Module({
  providers: [
    {
      provide: CRAWL_SERVICE,
      useFactory: () => new CrawlService(
        new BlumarqSource({
          baseUrl: process.env.IR_BASE_URL ?? 'https://ir.bluemarq.com',
          userAgent: process.env.IR_USER_AGENT ?? 'ir-crawl-demo/0.1 (+public-data-crawler)',
        }),
        new LocalCrawlStorage(process.env.IR_OUTPUT_DIR ?? 'data'),
      ),
    },
    {
      provide: SITE_CRAWL_SERVICE,
      useFactory: () => {
        const source = new BlumarqSource({
          baseUrl: process.env.IR_BASE_URL ?? 'https://ir.bluemarq.com',
          userAgent: process.env.IR_USER_AGENT ?? 'ir-crawl-demo/0.1 (+public-data-crawler)',
        });
        return new SiteCrawler(source, new LocalSiteStorage(process.env.IR_OUTPUT_DIR ?? 'data'));
      },
    },
    {
      provide: SITE_ASSET_SERVICE,
      useFactory: () => {
        const source = new BlumarqSource({
          baseUrl: process.env.IR_BASE_URL ?? 'https://ir.bluemarq.com',
          userAgent: process.env.IR_USER_AGENT ?? 'ir-crawl-demo/0.1 (+public-data-crawler)',
        });
        return new SiteAssetDownloader(source, new LocalSiteStorage(process.env.IR_OUTPUT_DIR ?? 'data'));
      },
    },
  ],
  exports: [CRAWL_SERVICE, SITE_CRAWL_SERVICE, SITE_ASSET_SERVICE],
})
export class AppModule {}
