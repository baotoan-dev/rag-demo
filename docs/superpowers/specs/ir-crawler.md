# IR Crawler Specification

## Goal

Build a NestJS/Node.js crawler that collects the complete public website data set from `https://ir.bluemarq.com/`, preserves original files, records related external links, and supports safe incremental recrawls.

## In scope

- Discover public URLs from `sitemap.xml` and recursively follow same-host internal links.
- Crawl every same-host HTML page, including detail pages, nested category pages, search/listing pages, and language variants.
- Extract page metadata, visible text, canonical URL, internal links, external related links, and asset links.
- Crawl the public HTML fragments exposed by:
  - `/cbtt/kinhdoanh/{lang}/{year}`
  - `/cbtt/bctc/{lang}/{year}`
  - `/cbtt/dhcd/{lang}/{year}`
  - `/cbtt/quantri/{lang}/{year}`
  - `/cbtt/batthuong/{lang}/{year}`
  - `/cbtt/dieule/{lang}/{year}`
- Extract report metadata and direct PDF/document links under `/uploads/topics/`.
- Download documents with retry, deduplication, checksum, and resumable HTTP support.
- Download same-host public documents and media assets referenced by crawled pages when the run enables asset downloading.
- Store normalized metadata in PostgreSQL and original files in S3-compatible storage such as MinIO.
- Support initial backfill and scheduled incremental crawling.
- Expose crawl-run status and a read-only document query API.

## Out of scope for the first release

- Login, CAPTCHA bypass, anti-bot evasion, or private data.
- Automatic crawling of external domains. External links are stored as related references; they require an explicit allowlist to crawl.
- Browser automation as the primary crawler.
- Full OCR and financial-table normalization. The first release stores raw files and extracted text when available; OCR is a follow-up worker.

## Non-functional requirements

- Respect `robots.txt`, public access boundaries, and a bounded request rate.
- Default to at most 4 concurrent source requests and configurable delays.
- Make every crawl item idempotent.
- Preserve source URL, retrieval timestamps, HTTP metadata, and SHA-256 checksums.
- Fail one source/year/document without losing the rest of a crawl run.
- Provide structured logs and metrics for requests, parsing, downloads, and failures.
