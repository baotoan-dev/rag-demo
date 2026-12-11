import 'reflect-metadata';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule, CRAWL_SERVICE, SITE_ASSET_SERVICE, SITE_CRAWL_SERVICE } from './app.module.js';
import { CrawlService } from './crawl/crawl.service.js';
import type { SourceKind } from './parser/parser.types.js';
import { SiteCrawler } from './site/site-crawler.js';
import { SiteAssetDownloader } from './site/site-asset-downloader.js';
import { curateDirectory } from './curation/curation-cli.js';
import { StagingExtractor } from './extraction/staging-extractor.js';
import { reviewExtractionDirectory } from './privacy/privacy-review.js';
import { applyApprovalDecisions, bulkApprove, writeApprovalTemplate } from './privacy/approval.js';
import { createDiagnosticChunks } from './rag/chunker.js';
import { buildReleasePackage, validateReleasePackage } from './release/release-package.js';
import { selectPilot } from './pilot/pilot-selector.js';
import { embedApprovedRelease, embedStagingChunks } from './rag/embedding-worker.js';
import { DeterministicTestEmbeddingProvider } from './rag/providers/deterministic-test-embedding.provider.js';
import { FileVectorStore } from './rag/file-vector-store.js';
import type { EmbeddingRecord } from './rag/embedding.types.js';
import { evaluateReleaseQuestions } from './evaluation/evaluation-runner.js';
import { OcrPdfExtractor } from './extraction/ocr-extractor.js';
import { runOcrBatch } from './extraction/ocr-batch.js';
import { buildUnreviewedHandoff } from './release/unreviewed-handoff.js';
import { buildSharedCorpusPackage } from './release/shared-corpus-package.js';
import { buildStagingRagPackage } from './release/staging-rag.js';
import { OllamaEmbeddingProvider } from './rag/providers/ollama-embedding.provider.js';
import { QdrantVectorStore } from './rag/qdrant-vector-store.js';
import { queryLocalRag } from './rag/local-rag.js';

async function run(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode === 'curate') {
    const report = await curateDirectory(options.input, options.output);
    console.log(JSON.stringify(report.counts, null, 2));
    return;
  }
  if (options.mode === 'extract') {
    const report = await new StagingExtractor().run({
      curatedDirectory: options.input,
      rawDirectory: options.rawRoot,
      assetDirectory: options.assetsDir,
      outputDirectory: options.output,
      pageLimit: options.pageLimit,
      assetLimit: options.assetLimit,
    });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'privacy') {
    const report = await reviewExtractionDirectory({ extractionDirectory: options.input, outputDirectory: options.output });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'approval-template') {
    const count = await writeApprovalTemplate(options.input, options.output);
    console.log(JSON.stringify({ documentsSelected: count, template: `${options.output}/approval-decisions.template.jsonl` }, null, 2));
    return;
  }
  if (options.mode === 'approve') {
    const report = await applyApprovalDecisions(options.input, options.decisions, options.output);
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'approve-all') {
    const report = await bulkApprove(options.input, options.output, { reviewer: options.reviewer, reason: options.reason, reviewedAt: options.reviewedAt });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'chunk-dry-run') {
    const report = await createDiagnosticChunks({ privacyDirectory: options.input, outputDirectory: options.output, maxTokens: options.maxTokens, overlapTokens: options.overlapTokens });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'release') {
    const manifest = await buildReleasePackage({ approvalDirectory: options.approvalDirectory, privacyDirectory: options.privacyDirectory, diagnosticDirectory: options.diagnosticDirectory, extractionDirectory: options.extractionDirectory, outputDirectory: options.output, pipelineVersion: '0.1.0' });
    console.log(JSON.stringify(manifest, null, 2));
    return;
  }
  if (options.mode === 'release-validate') {
    const result = await validateReleasePackage(options.input, { requireReady: options.requireReady });
    console.log(JSON.stringify(result, null, 2));
    if (!result.valid) process.exitCode = 2;
    return;
  }
  if (options.mode === 'pilot') {
    const report = await selectPilot({ curatedDirectory: options.input, outputDirectory: options.output, pageLimit: options.pageLimit, assetLimit: options.assetLimit });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'embed-test') {
    const report = await embedApprovedRelease({
      releaseDirectory: options.releaseDirectory,
      outputDirectory: options.output,
      provider: new DeterministicTestEmbeddingProvider(options.dimensions),
      model: options.model,
      modelVersion: options.modelVersion,
    });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'rag-staging') {
    const manifest = await buildStagingRagPackage({ approvedCorpusPath: options.input, outputDirectory: options.output, sourceReleaseId: options.sourceReleaseId });
    console.log(JSON.stringify(manifest, null, 2));
    return;
  }
  if (options.mode === 'embed-staging') {
    const report = await embedStagingChunks({ stagingDirectory: options.stagingDirectory, outputDirectory: options.output, provider: new DeterministicTestEmbeddingProvider(options.dimensions), model: options.model, modelVersion: options.modelVersion, batchSize: options.batchSize });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'embed-ollama-staging') {
    const report = await embedStagingChunks({ stagingDirectory: options.stagingDirectory, outputDirectory: options.output, provider: new OllamaEmbeddingProvider(options.ollamaUrl, options.batchSize, 180_000, options.parallelism), model: options.model, modelVersion: options.modelVersion, batchSize: options.batchSize });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'index-test') {
    const records = (await readFile(options.input, 'utf8')).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as EmbeddingRecord);
    if (records.length === 0) throw new Error('No embedding records found for local index');
    const store = new FileVectorStore(join(options.output, 'vectors.jsonl'));
    await store.upsert(records);
    const sampleResults = await store.query(records[0].vector, { limit: Math.min(3, records.length), releaseId: records[0].releaseId });
    await mkdir(options.output, { recursive: true });
    await writeFile(join(options.output, 'index-report.json'), `${JSON.stringify({ schemaVersion: 'rag-test-index-report-v1', releaseId: records[0].releaseId, provider: records[0].provider, productionReady: false, recordsIndexed: records.length, sampleQueryChunkId: records[0].chunkId, sampleResults }, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ recordsIndexed: records.length, output: options.output, productionReady: false, sampleResults }, null, 2));
    return;
  }
  if (options.mode === 'index-qdrant') {
    const records = (await readFile(options.input, 'utf8')).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as EmbeddingRecord);
    if (records.length === 0) throw new Error('No embedding records found for Qdrant index');
    const store = new QdrantVectorStore({ baseUrl: options.qdrantUrl, collection: options.collection, batchSize: options.batchSize });
    await store.upsert(records);
    const sampleResults = await store.query(records[0].vector, { limit: Math.min(3, records.length), releaseId: records[0].releaseId });
    await mkdir(options.output, { recursive: true });
    await writeFile(join(options.output, 'index-report.json'), `${JSON.stringify({ schemaVersion: 'rag-qdrant-index-report-v1', releaseId: records[0].releaseId, provider: records[0].provider, productionReady: false, recordsIndexed: records.length, collection: options.collection, sampleResults }, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ recordsIndexed: records.length, collection: options.collection, output: options.output, productionReady: false, sampleResults }, null, 2));
    return;
  }
  if (options.mode === 'query-local') {
    const result = await queryLocalRag({ query: options.queryText, ollamaUrl: options.ollamaUrl, qdrantUrl: options.qdrantUrl, collection: options.collection, embeddingModel: options.embeddingModel, chatModel: options.chatModel, limit: options.limit });
    await mkdir(options.output, { recursive: true });
    await writeFile(join(options.output, 'query-result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (options.mode === 'evaluate') {
    const report = await evaluateReleaseQuestions({ releaseDirectory: options.releaseDirectory, outputDirectory: options.output, questionsPath: options.questionsPath });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'ocr') {
    const report = await runOcrBatch({
      extractionDirectory: options.extractionDirectory,
      curatedDirectory: options.curatedDirectory,
      assetDirectory: options.assetsDir,
      outputDirectory: options.output,
      sourceUrls: options.ocrUrls,
      extractor: new OcrPdfExtractor(undefined, options.pdftoppmPath, options.tesseractPath),
    });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (options.mode === 'handoff-unreviewed') {
    const manifest = await buildUnreviewedHandoff({ privacyDirectory: options.privacyDirectory, diagnosticDirectory: options.diagnosticDirectory, outputDirectory: options.output });
    console.log(JSON.stringify(manifest, null, 2));
    return;
  }
  if (options.mode === 'shared-package') {
    const manifest = await buildSharedCorpusPackage({ sourceDirectory: options.sourceDirectory, processedDirectory: options.processedDirectory, ragDirectory: options.ragDirectory, outputDirectory: options.output });
    console.log(JSON.stringify(manifest, null, 2));
    return;
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    if (options.mode === 'site') {
      const summary = await app.get<SiteCrawler>(SITE_CRAWL_SERVICE).crawl({
        maxPages: options.maxPages,
        downloadAssets: options.downloadAssets,
        requestDelayMs: options.delayMs,
        checkpointPath: options.checkpointPath,
        resume: options.resume,
        lockPath: options.lockPath,
      });
      console.log(JSON.stringify(summary, null, 2));
      if (summary.failedPages > 0) process.exitCode = 2;
    } else if (options.mode === 'assets') {
      const manifest = await readFile(options.manifest, 'utf8');
      const urls = manifest.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line).assetUrl as string);
      const summary = await app.get<SiteAssetDownloader>(SITE_ASSET_SERVICE).download(urls, options.delayMs, options.assetConcurrency);
      console.log(JSON.stringify(summary, null, 2));
      if (summary.failed > 0) process.exitCode = 2;
    } else {
      const summary = await app.get<CrawlService>(CRAWL_SERVICE).crawl(options);
      console.log(JSON.stringify(summary, null, 2));
      if (summary.failedTargets > 0) process.exitCode = 2;
    }
  } finally {
    await app.close();
  }
}

function parseArgs(args: string[]) {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith('--')) continue;
    const [key, inlineValue] = arg.slice(2).split('=', 2);
    const next = args[index + 1];
    const consumesNext = inlineValue === undefined && next !== undefined && !next.startsWith('--');
    values.set(key, inlineValue ?? (consumesNext ? next : 'true'));
    if (consumesNext) index += 1;
  }

  const kinds = (values.get('kind') ?? 'bctc').split(',') as SourceKind[];
  const languages = (values.get('lang') ?? 'vn').split(',') as Array<'vn' | 'en'>;
  const years = (values.get('year') ?? String(new Date().getUTCFullYear())).split(',').map(Number);
  const downloadLimit = Number(values.get('download-limit') ?? '0');
  const mode = (values.get('mode') ?? 'category') as 'site' | 'assets' | 'curate' | 'extract' | 'privacy' | 'approval-template' | 'approve' | 'approve-all' | 'chunk-dry-run' | 'release' | 'release-validate' | 'pilot' | 'embed-test' | 'rag-staging' | 'embed-staging' | 'embed-ollama-staging' | 'index-test' | 'index-qdrant' | 'query-local' | 'evaluate' | 'ocr' | 'handoff-unreviewed' | 'shared-package' | 'category';
  const maxPages = Number(values.get('max-pages') ?? '0') || undefined;
  const delayMs = Number(values.get('delay-ms') ?? '150');
  const downloadAssets = values.has('download-assets');
  const checkpointPath = values.get('checkpoint');
  const resume = values.has('resume');
  const lockPath = values.get('lock');
  const assetConcurrency = Number(values.get('asset-concurrency') ?? '1');
  const manifest = values.get('manifest') ?? `${values.get('out') ?? 'data'}/asset-manifest.jsonl`;
  const input = values.get('input') ?? 'data/site-full';
  const output = values.get('out') ?? 'data/chatbot-corpus';
  const rawRoot = values.get('raw-root') ?? 'data/site-full';
  const assetsDir = values.get('assets-dir') ?? 'data/site-full/assets';
  const pageLimit = values.has('page-limit') ? Number(values.get('page-limit')) : 50;
  const assetLimit = values.has('asset-limit') ? Number(values.get('asset-limit')) : 50;
  const decisions = values.get('decisions') ?? `${values.get('input') ?? 'data/privacy-reviewed'}/approval-decisions.jsonl`;
  const reviewer = values.get('reviewer') ?? 'product-owner';
  const reason = values.get('reason') ?? 'PO authorized bulk approval for chatbot staging; technical gates remain enforced';
  const reviewedAt = values.get('reviewed-at') ?? new Date().toISOString();
  const maxTokens = Number(values.get('max-tokens') ?? '700');
  const overlapTokens = Number(values.get('overlap-tokens') ?? '80');
  const releaseDirectory = values.get('release-dir') ?? values.get('input') ?? 'data/pilot-release-approved';
  const sourceReleaseId = values.get('source-release-id') ?? 'ir-corpus-20261211075852';
  const dimensions = Number(values.get('dimensions') ?? '32');
  const model = values.get('model') ?? 'deterministic-test';
  const modelVersion = values.get('model-version') ?? 'v1';
  const ollamaUrl = values.get('ollama-url') ?? 'http://127.0.0.1:11434';
  const qdrantUrl = values.get('qdrant-url') ?? 'http://127.0.0.1:6333';
  const collection = values.get('collection') ?? 'ir_crawl_staging';
  const batchSize = Number(values.get('batch-size') ?? '8');
  const parallelism = Number(values.get('parallelism') ?? '1');
  const queryText = values.get('query') ?? '';
  const embeddingModel = values.get('embed-model') ?? 'bge-m3';
  const chatModel = values.get('chat-model') ?? 'qwen3:0.6b';
  const limit = Number(values.get('limit') ?? '5');
  const questionsPath = values.get('questions');
  const requireReady = values.has('require-ready');
  const curatedDirectory = values.get('curated-dir') ?? 'data/chatbot-corpus';
  const tesseractPath = values.get('tesseract-path') ?? process.env.TESSERACT_PATH ?? 'tesseract';
  const pdftoppmPath = values.get('pdftoppm-path') ?? process.env.PDFTOPPM_PATH ?? 'pdftoppm';
  const ocrUrls = values.get('ocr-urls') ? new Set(values.get('ocr-urls')!.split(',').map((url) => url.trim()).filter(Boolean)) : undefined;
  const approvalDirectory = values.get('approval-dir') ?? 'data/approval-pending';
  const privacyDirectory = values.get('privacy-dir') ?? 'data/privacy-reviewed';
  const diagnosticDirectory = values.get('diagnostic-dir') ?? 'data/diagnostic-chunks';
  const extractionDirectory = values.get('extraction-dir') ?? 'data/staging-extracted';
  if (years.some((year) => !Number.isInteger(year)) || downloadLimit < 0) {
    throw new Error('Invalid --year or --download-limit');
  }
  if (values.has('out')) process.env.IR_OUTPUT_DIR = values.get('out');
  if (mode === 'site') return { mode, maxPages, delayMs, downloadAssets, checkpointPath, resume, lockPath };
  if (mode === 'assets') return { mode, delayMs, manifest, assetConcurrency };
  if (mode === 'curate') return { mode, input, output };
  if (mode === 'extract') return { mode, input, rawRoot, assetsDir, output, pageLimit, assetLimit };
  if (mode === 'privacy') return { mode, input: values.get('input') ?? 'data/staging-extracted', output: values.get('out') ?? 'data/privacy-reviewed' };
  if (mode === 'approval-template') return { mode, input: values.get('input') ?? 'data/privacy-reviewed', output: values.get('out') ?? 'data/approval' };
  if (mode === 'approve') return { mode, input: values.get('input') ?? 'data/privacy-reviewed', decisions, output: values.get('out') ?? 'data/approval' };
  if (mode === 'approve-all') return { mode, input: values.get('input') ?? 'data/full-privacy', output: values.get('out') ?? 'data/full-approval-bulk', reviewer, reason, reviewedAt };
  if (mode === 'chunk-dry-run') return { mode, input: values.get('input') ?? 'data/privacy-reviewed', output: values.get('out') ?? 'data/diagnostic-chunks', maxTokens, overlapTokens };
  if (mode === 'release') return { mode, approvalDirectory, privacyDirectory, diagnosticDirectory, extractionDirectory, output: values.get('out') ?? 'data/final-release' };
  if (mode === 'release-validate') return { mode, input: values.get('input') ?? 'data/final-release', requireReady };
  if (mode === 'pilot') return { mode, input: values.get('input') ?? 'data/chatbot-corpus', output: values.get('out') ?? 'data/pilot-corpus', pageLimit, assetLimit };
  if (mode === 'embed-test') return { mode, releaseDirectory, output: values.get('out') ?? 'data/pilot-embedding-test', dimensions, model, modelVersion };
  if (mode === 'rag-staging') return { mode, input: values.get('input') ?? 'data/full-release-bulk-20261211-v2/approved/approved-corpus.jsonl', output: values.get('out') ?? 'data/rag-staging', sourceReleaseId };
  if (mode === 'embed-staging') return { mode, stagingDirectory: values.get('staging-dir') ?? 'data/rag-staging', output: values.get('out') ?? 'data/rag-staging-embedding', dimensions, model, modelVersion };
  if (mode === 'embed-ollama-staging') return { mode, stagingDirectory: values.get('staging-dir') ?? 'data/rag-staging', output: values.get('out') ?? 'data/rag-ollama-embedding', model, modelVersion, ollamaUrl, batchSize, parallelism };
  if (mode === 'index-test') return { mode, input: values.get('input') ?? 'data/pilot-embedding-test/embeddings.jsonl', output: values.get('out') ?? 'data/pilot-vector-index-test' };
  if (mode === 'index-qdrant') return { mode, input: values.get('input') ?? 'data/rag-ollama-embedding/embeddings.jsonl', output: values.get('out') ?? 'data/rag-qdrant-index', qdrantUrl, collection, batchSize };
  if (mode === 'query-local') return { mode, queryText, output: values.get('out') ?? 'data/rag-local-query', ollamaUrl, qdrantUrl, collection, embeddingModel, chatModel, limit };
  if (mode === 'evaluate') return { mode, releaseDirectory, output: values.get('out') ?? 'data/pilot-evaluation', questionsPath };
  if (mode === 'ocr') return { mode, extractionDirectory: values.get('input') ?? 'data/full-extracted', curatedDirectory, assetsDir: values.get('assets-dir') ?? 'data/site-full/assets', output: values.get('out') ?? 'data/full-extracted-ocr', tesseractPath, pdftoppmPath, ocrUrls };
  if (mode === 'handoff-unreviewed') return { mode, privacyDirectory: values.get('privacy-dir') ?? 'data/full-privacy', diagnosticDirectory: values.get('diagnostic-dir') ?? 'data/full-diagnostic-chunks', output: values.get('out') ?? 'data/chatbot-handoff-unreviewed' };
  if (mode === 'shared-package') return { mode, sourceDirectory: values.get('source-dir') ?? 'data/site-full', processedDirectory: values.get('processed-dir') ?? 'data/full-privacy', ragDirectory: values.get('rag-dir') ?? 'data/chatbot-handoff-unreviewed', output: values.get('out') ?? 'data/shared-corpus' };
  return { mode, years, languages, kinds, downloadLimit };
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
