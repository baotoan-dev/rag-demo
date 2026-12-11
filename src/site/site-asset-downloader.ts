export interface SiteAssetSource {
  download(url: string): Promise<Response>;
}

export interface SiteAssetStorage {
  saveAsset(url: string, response: Response): Promise<void>;
  hasAsset?(url: string): Promise<boolean>;
}

export interface SiteAssetDownloadSummary {
  requested: number;
  downloaded: number;
  skipped: number;
  failed: number;
  errors: Array<{ url: string; message: string }>;
}

export class SiteAssetDownloader {
  constructor(
    private readonly source: SiteAssetSource,
    private readonly storage: SiteAssetStorage,
  ) {}

  async download(urls: string[], delayMs = 0, concurrency = 1): Promise<SiteAssetDownloadSummary> {
    const uniqueUrls = [...new Set(urls)];
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw new Error('Asset concurrency must be an integer between 1 and 8');
    const summary: SiteAssetDownloadSummary = { requested: uniqueUrls.length, downloaded: 0, skipped: 0, failed: 0, errors: [] };
    let nextIndex = 0;
    const worker = async (): Promise<void> => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= uniqueUrls.length) return;
        const url = uniqueUrls[index];
        await this.downloadOne(url, summary, delayMs);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, uniqueUrls.length) }, () => worker()));
    return summary;
  }

  private async downloadOne(url: string, summary: SiteAssetDownloadSummary, delayMs: number): Promise<void> {
    try {
      if (await this.storage.hasAsset?.(url)) {
        summary.skipped += 1;
        return;
      }
      const response = await this.source.download(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await this.storage.saveAsset(url, response);
      summary.downloaded += 1;
    } catch (error) {
      summary.failed += 1;
      summary.errors.push({ url, message: error instanceof Error ? error.message : String(error) });
    }
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}
