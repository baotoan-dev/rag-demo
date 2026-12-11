# IR Crawler NestJS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a production-shaped NestJS crawler for the complete public BLUEMARQ IR website, including sitemap/internal-link discovery, every HTML/detail page, same-host assets, related external links, incremental crawling, and crawl observability.

**Architecture:** Use a NestJS modular monolith with a separate BullMQ worker process sharing the same application modules. A site adapter seeds the crawl from `sitemap.xml`, follows same-host links with a bounded BFS, parses HTML into page records and asset references, and stores external links as related references. PostgreSQL is the system of record; Redis is the queue and short-lived coordination store; a document worker downloads same-host assets into S3-compatible storage.

**Tech Stack:** Node.js 22+, NestJS, TypeScript, Axios or undici, Cheerio, BullMQ, Redis, PostgreSQL, Prisma, S3-compatible storage/MinIO, Pino, Vitest or Jest, Testcontainers for integration tests.

**Spec:** `docs/superpowers/specs/ir-crawler.md`

## Global Constraints

- Crawl only public URLs and public documents from `https://ir.bluemarq.com/`.
- Treat `ir.bluemarq.com` as the default crawl boundary; external hosts are recorded but not crawled without an explicit allowlist.
- Use direct HTTP requests as the primary mechanism; Playwright is not part of the first release.
- Default to at most 4 concurrent source requests and configurable delays.
- Respect `robots.txt`; do not implement CAPTCHA bypass, anti-bot evasion, or authentication bypass.
- Keep raw downloaded documents and source URLs for auditability.
- All crawl commands must be idempotent and safe to retry.
- Store timestamps in UTC and preserve the source's displayed date separately when parsing is ambiguous.

## Review Focus

- A source endpoint returns an empty HTML fragment: treat it as a successful no-op, not a failed run; test in `source-fragment.parser.spec.ts`.
- A PDF link contains spaces, Vietnamese characters, or a query string: canonicalize without changing the resource; test in `url-normalizer.spec.ts`.
- The same PDF appears in multiple categories: create one asset with multiple references; test in `document-deduplication.spec.ts`.
- A document download is interrupted or returns `429/5xx`: retry with backoff and preserve the item as retryable; test in `document-downloader.spec.ts`.
- One year/category fails while others succeed: mark only that item failed and complete the run with a summarized partial-failure status; test in `crawl-orchestrator.spec.ts`.

## File Map

Create the following focused units:

- `src/config/` — validated runtime configuration.
- `src/database/` — Prisma client, migrations, and persistence repositories.
- `src/source/` — BLUEMARQ URL definitions, HTTP client, robots policy, sitemap and fragment discovery.
- `src/parser/` — HTML fragment and detail-page parsers.
- `src/documents/` — asset download, hashing, object storage, and text extraction boundary.
- `src/crawl/` — crawl-run orchestration, BullMQ jobs, scheduling, and status transitions.
- `src/api/` — run and document read APIs.
- `test/fixtures/` — representative HTML fragments and mocked HTTP responses.

### Task 1: Bootstrap the NestJS application and runtime configuration

**Files:**
- Create: `package.json`, `tsconfig.json`, `nest-cli.json`
- Create: `src/main.ts`, `src/app.module.ts`
- Create: `src/config/configuration.ts`, `src/config/env.validation.ts`
- Create: `.env.example`
- Test: `test/config/env.validation.spec.ts`

**Interfaces:**
- Produces `AppConfig` with `source.baseUrl`, `source.userAgent`, `source.maxConcurrency`, `source.minDelayMs`, `database.url`, `redis.url`, `storage.endpoint`, `storage.bucket`, and `crawl.defaultYears`.

- [ ] **Step 1: Write the failing configuration tests**

  Assert that a valid environment produces typed values, missing `DATABASE_URL` fails startup validation, and `CRAWL_MAX_CONCURRENCY` cannot be less than 1 or greater than 4 by default.

- [ ] **Step 2: Run `npm test -- env.validation.spec.ts` and verify failure**

- [ ] **Step 3: Implement the NestJS bootstrap and validated configuration**

  Use `@nestjs/config`; keep secrets out of source control; set the source base URL to `https://ir.bluemarq.com` in `.env.example`.

- [ ] **Step 4: Run the focused test and `npm run build`; verify both pass**

- [ ] **Step 5: Commit**

  `git add package.json src .env.example test && git commit -m "chore: bootstrap ir crawler"`

### Task 2: Add the persistence model and repositories

**Files:**
- Create: `prisma/schema.prisma`, `prisma/seed.ts`
- Create: `src/database/prisma.service.ts`, `src/database/database.module.ts`
- Create: `src/database/repositories/crawl-run.repository.ts`
- Create: `src/database/repositories/document.repository.ts`
- Create: `src/database/repositories/asset.repository.ts`
- Test: `test/database/repositories.spec.ts`

**Interfaces:**
- `CrawlRunRepository.create(input: CreateCrawlRunInput): Promise<CrawlRun>`
- `CrawlRunRepository.updateItemStatus(input: UpdateCrawlItemStatusInput): Promise<void>`
- `DocumentRepository.upsert(input: UpsertDocumentInput): Promise<DocumentRecord>`
- `AssetRepository.upsert(input: UpsertAssetInput): Promise<AssetRecord>`

**Data model decisions:**

- `crawl_runs`: run id, mode, requested years/languages, status, counters, started/completed timestamps, error summary.
- `crawl_items`: run id, item key, source kind, language, year, URL, status, attempts, last error.
- `documents`: canonical detail URL, title, category, report type, year, quarter, source date, language, raw metadata, first/last seen.
- `assets`: canonical file URL, filename, content type, byte size, last-modified, object key, SHA-256, download status.
- `document_assets`: many-to-many relation between documents and assets.

  Add unique constraints on `documents.canonical_url`, `assets.canonical_url`, and `(crawl_run_id, item_key)`. Use indexes for `year`, `category`, `published_at`, and asset status.

- [ ] **Step 1: Write repository tests against a test database or Prisma mock**

  Assert idempotent upsert, many-to-many asset linking, and item-level failure persistence.

- [ ] **Step 2: Run the focused tests and verify failure**

- [ ] **Step 3: Implement the Prisma schema, migration, service, and repository methods**

- [ ] **Step 4: Run migration and focused tests; verify pass**

- [ ] **Step 5: Commit**

  `git add prisma src/database test/database && git commit -m "feat: add crawler persistence model"`

### Task 3: Implement the source HTTP client and URL policy

**Files:**
- Create: `src/source/source.constants.ts`
- Create: `src/source/source-http.client.ts`
- Create: `src/source/robots-policy.service.ts`
- Create: `src/source/url-normalizer.ts`
- Test: `test/source/url-normalizer.spec.ts`
- Test: `test/source/source-http.client.spec.ts`

**Interfaces:**
- `SourceHttpClient.getText(url: URL, options?: RequestOptions): Promise<SourceResponse<string>>`
- `SourceHttpClient.getStream(url: URL, options?: RequestOptions): Promise<SourceResponse<NodeJS.ReadableStream>>`
- `UrlNormalizer.canonicalize(input: string, baseUrl: URL): URL`
- `RobotsPolicy.assertAllowed(url: URL): Promise<void>`

**Behavior:**

- Set an identifiable user agent containing application name and contact configuration.
- Use bounded concurrency outside the client and per-request timeout inside it.
- Retry only network errors, `408`, `429`, and `5xx`, with exponential backoff and jitter.
- Do not retry `4xx` except `408` and `429`.
- Normalize relative URLs, percent-encode unsafe path characters, remove tracking query parameters, and retain resource-relevant query parameters.
- Cache `robots.txt` for the process lifetime and fail closed if it cannot be evaluated for a new host.

- [ ] **Step 1: Add fixtures and failing tests for URL normalization, retry classification, and timeout behavior**

- [ ] **Step 2: Run focused tests and verify failure**

- [ ] **Step 3: Implement the HTTP client, URL normalizer, and robots policy**

- [ ] **Step 4: Run focused tests and verify pass**

- [ ] **Step 5: Commit**

  `git add src/source test/source && git commit -m "feat: add safe source http client"`

### Task 4: Implement sitemap and category discovery

**Files:**
- Create: `src/source/sitemap-discovery.service.ts`
- Create: `src/source/category-discovery.service.ts`
- Create: `src/source/source.types.ts`
- Test: `test/source/discovery.spec.ts`
- Fixture: `test/fixtures/sitemap.xml`, `test/fixtures/cong-bo-thong-tin.html`

**Interfaces:**
- `SitemapDiscoveryService.discover(): Promise<DiscoveredUrl[]>`
- `CategoryDiscoveryService.discoverTargets(input: DiscoveryInput): Promise<CrawlTarget[]>`
- `CrawlTarget = { kind: SourceKind; lang: 'vn' | 'en'; year: number; endpoint: URL }`

**Behavior:**

- Parse `sitemap.xml` for backfill detail URLs.
- Parse the disclosure page to discover available years and languages rather than hardcoding only the currently visible year.
- Generate targets for `kinhdoanh`, `bctc`, `dhcd`, `quantri`, `batthuong`, and `dieule`.
- Support explicit year/language filters for repeatable backfills.

- [ ] **Step 1: Write fixtures and failing tests for sitemap URLs, year extraction, and target generation**

- [ ] **Step 2: Run `npm test -- discovery.spec.ts` and verify failure**

- [ ] **Step 3: Implement both discovery services**

- [ ] **Step 4: Run the focused tests and verify pass**

- [ ] **Step 5: Commit**

  `git add src/source test/source test/fixtures && git commit -m "feat: discover ir crawl targets"`

### Task 5: Parse HTML fragments and detail pages

**Files:**
- Create: `src/parser/source-fragment.parser.ts`
- Create: `src/parser/detail-page.parser.ts`
- Create: `src/parser/parser.types.ts`
- Test: `test/parser/source-fragment.parser.spec.ts`
- Test: `test/parser/detail-page.parser.spec.ts`
- Fixture: `test/fixtures/cbtt-bctc-2026.html`, `test/fixtures/cbtt-batthuong-2026.html`, `test/fixtures/detail-page.html`

**Interfaces:**
- `SourceFragmentParser.parse(input: ParseFragmentInput): ParsedDocument[]`
- `DetailPageParser.parse(input: ParseDetailInput): ParsedDocument`
- `ParsedDocument = { title; detailUrl?; fileUrls: string[]; category; reportType?; year?; quarter?; sourceDate?; language; rawMetadata }`

**Behavior:**

- Parse links and nearby table/div fields using semantic structure, not CSS class names alone.
- Preserve unknown fields in `rawMetadata`.
- Return zero records for empty fragments.
- Parse Vietnamese date formats and retain the original date string when conversion is ambiguous.
- Extract every direct document link, including links with spaces or encoded characters.

- [ ] **Step 1: Write failing parser tests for normal rows, empty fragments, missing dates, and duplicate links**

- [ ] **Step 2: Run focused parser tests and verify failure**

- [ ] **Step 3: Implement Cheerio-based parsers with typed outputs**

- [ ] **Step 4: Run focused parser tests and verify pass**

- [ ] **Step 5: Commit**

  `git add src/parser test/parser test/fixtures && git commit -m "feat: parse ir html records"`

### Task 6: Implement document download and object storage

**Files:**
- Create: `src/documents/object-storage.port.ts`
- Create: `src/documents/s3-object-storage.adapter.ts`
- Create: `src/documents/document-downloader.service.ts`
- Create: `src/documents/content-hash.service.ts`
- Create: `src/documents/text-extraction.port.ts`
- Test: `test/documents/document-downloader.spec.ts`
- Test: `test/documents/document-deduplication.spec.ts`

**Interfaces:**
- `ObjectStoragePort.put(input: PutObjectInput): Promise<StoredObject>`
- `DocumentDownloader.download(input: DownloadInput): Promise<DownloadedAsset>`
- `ContentHashService.sha256(stream: NodeJS.ReadableStream): Promise<string>`

**Behavior:**

- Use `HEAD` when supported to compare content length and `Last-Modified`; fall back to a conditional `GET`.
- Support `Range` requests for interrupted downloads where the server provides a valid `Content-Range`.
- Stream to a temporary file/object, calculate SHA-256, then atomically mark the asset downloaded.
- Object key format: `ir/{language}/{year}/{sha256}-{safe-filename}`.
- Do not trust remote filenames for filesystem paths; sanitize only the local/object key representation while preserving the original filename in metadata.
- Keep the original PDF unchanged. Text extraction is best-effort and must not make download status fail.

- [ ] **Step 1: Write failing tests for a successful stream, `206` resume, `429` retry, checksum, and duplicate asset**

- [ ] **Step 2: Run focused tests and verify failure**

- [ ] **Step 3: Implement the storage adapter, downloader, and hashing service**

- [ ] **Step 4: Run focused tests and verify pass**

- [ ] **Step 5: Commit**

  `git add src/documents test/documents && git commit -m "feat: download and preserve ir assets"`

### Task 7: Build crawl orchestration and BullMQ jobs

**Files:**
- Create: `src/crawl/crawl.types.ts`
- Create: `src/crawl/crawl-orchestrator.service.ts`
- Create: `src/crawl/crawl-queue.module.ts`
- Create: `src/crawl/crawl.processor.ts`
- Create: `src/crawl/crawl.scheduler.ts`
- Test: `test/crawl/crawl-orchestrator.spec.ts`

**Interfaces:**
- `CrawlOrchestrator.start(input: StartCrawlInput): Promise<CrawlRun>`
- `CrawlOrchestrator.processTarget(runId: string, target: CrawlTarget): Promise<TargetResult>`
- `CrawlOrchestrator.processAsset(runId: string, documentId: string, fileUrl: URL): Promise<AssetResult>`
- `StartCrawlInput = { mode: 'backfill' | 'incremental'; years?: number[]; languages?: ('vn' | 'en')[] }`

**Behavior:**

- `backfill`: sitemap + all requested source targets.
- `incremental`: current year plus sitemap/category discovery; rely on upserts and asset metadata to avoid duplicate work.
- Enqueue one job per source target and one job per document asset.
- Use deterministic `itemKey` values such as `fragment:bctc:vn:2026` and `asset:{canonicalUrl}`.
- Use BullMQ attempts for transient errors but persist permanent failures in `crawl_items`.
- Finish a run as `succeeded`, `partial`, or `failed` based on item outcomes; never fail the whole run for one target.
- Add a daily scheduler for incremental mode, with cron configurable by environment.

- [ ] **Step 1: Write failing orchestration tests for idempotency, partial failure, and retryable item status**

- [ ] **Step 2: Run focused tests and verify failure**

- [ ] **Step 3: Implement the orchestrator, processor, and scheduler**

- [ ] **Step 4: Run focused tests and verify pass**

- [ ] **Step 5: Commit**

  `git add src/crawl test/crawl && git commit -m "feat: orchestrate crawl jobs"`

### Task 8: Expose control and read APIs

**Files:**
- Create: `src/api/crawl.controller.ts`
- Create: `src/api/document.controller.ts`
- Create: `src/api/api.module.ts`
- Create: `test/api/crawl.e2e-spec.ts`

**Interfaces:**
- `POST /crawl/runs` with body `{ mode, years?, languages? }` returns `{ runId, status }`.
- `GET /crawl/runs/:id` returns status, counters, timestamps, and failed item summary.
- `GET /documents` supports `category`, `year`, `language`, `status`, `page`, and `limit`.
- `GET /documents/:id` returns metadata and asset references, never the raw file bytes by default.

**Behavior:**

- Validate all request input with DTOs and class-validator.
- Limit page size to 100.
- Keep trigger endpoints protected by a configurable internal API key or disable them outside a trusted network.
- Return stable error shapes and correlation/run ids.

- [ ] **Step 1: Write failing e2e tests for starting a run, reading status, pagination, and invalid input**

- [ ] **Step 2: Run e2e tests and verify failure**

- [ ] **Step 3: Implement controllers, DTOs, and API module**

- [ ] **Step 4: Run e2e tests and verify pass**

- [ ] **Step 5: Commit**

  `git add src/api test/api && git commit -m "feat: expose crawl and document api"`

### Task 9: Add observability, Docker services, and operational verification

**Files:**
- Create: `src/observability/logger.ts`, `src/observability/metrics.ts`
- Create: `docker-compose.yml`
- Create: `Dockerfile`
- Create: `docs/operations.md`
- Modify: `README.md`
- Test: `test/smoke/ir-crawler.smoke.spec.ts`

**Behavior:**

- Emit structured logs with `runId`, `itemKey`, `sourceUrl`, status, latency, retry count, and error class.
- Expose metrics for request count/latency, parser records, download bytes, queue depth, and failures.
- Provide local PostgreSQL, Redis, and MinIO services in Docker Compose.
- Document worker and API startup, migrations, backfill command, incremental schedule, cleanup of temporary files, and backup of database/object storage.
- Add a smoke test using mocked HTTP fixtures so normal CI does not depend on the live site.

- [ ] **Step 1: Write the smoke test and operational acceptance checklist**

- [ ] **Step 2: Run it and verify the incomplete system fails**

- [ ] **Step 3: Add logging, metrics, Docker services, and operational documentation**

- [ ] **Step 4: Run the complete verification suite**

  Run: `npm run lint && npm test -- --runInBand && npm run build`

  Expected: lint, unit/integration tests, smoke tests, and build all pass.

- [ ] **Step 5: Run a controlled live smoke crawl**

  Crawl one current year and one language with concurrency `1`; verify at least one fragment is parsed, one asset is persisted, and the source is not hit outside the configured request budget.

- [ ] **Step 6: Commit**

  `git add . && git commit -m "chore: operationalize ir crawler"`

## Delivery Milestones

1. Tasks 1–3: runnable NestJS service with safe HTTP and persistence foundations.
2. Tasks 4–5: source discovery and parser validated against fixtures.
3. Tasks 6–7: end-to-end crawl pipeline with durable files and retryable jobs.
4. Task 8: controlled API for operations and consumers.
5. Task 9: local deployment, metrics, documentation, and controlled live verification.

## Explicit Non-Goals for Future Work

- OCR worker for scanned PDFs using Tesseract/OCRmyPDF.
- Financial statement table extraction and normalized accounting facts.
- Full-text search using OpenSearch/Elasticsearch.
- Browser fallback for site changes, added only after an observed source incompatibility.
