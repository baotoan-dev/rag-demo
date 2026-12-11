# Chatbot Data Curation Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create a safe, reviewable candidate dataset from the full IR crawl, then validate bounded text extraction before any embedding or model training.

**Architecture:** Add a deterministic curation layer over `data/site-full/pages.jsonl` and `asset-manifest.jsonl`. The curator classifies source pages and same-host assets by policy, flags likely personal data, deduplicates by URL/hash, and writes JSONL manifests that downstream extractors and RAG ingestion can consume.

**Tech Stack:** TypeScript, Node.js, NestJS application context, Vitest, JSONL, SHA-256 provenance.

**Spec:** `docs/superpowers/specs/chatbot-data-pipeline.md`

## Global Constraints

- The first release uses RAG; do not fine-tune factual content into model weights.
- Only same-host public content is an authoritative source.
- Suspected personal or confidential data is not training-eligible by default.
- Vietnamese and English sources remain separate records.
- Every selected item retains source URL, crawl timestamp, and provenance.
- This phase does not download more assets or call an embedding/model API.

## Review Focus

- A page is a category/index page rather than an answer-bearing detail page: retain it only as low-priority index context.
- A report title mentions internal-person/major-shareholder transactions: flag `requiresReview` and exclude from training eligibility.
- The same PDF is referenced by multiple pages/languages: emit one deduplicated asset with all source references.
- A URL contains a pagination/search query: classify as index/excluded rather than treating it as a unique factual document.
- An external link appears in the crawl: record it only as a related reference and never select it as authoritative content.

### Task 1: Implement deterministic corpus curation

**Files:**
- Create: `src/curation/corpus-curator.ts`
- Create: `src/curation/curation.types.ts`
- Create: `src/curation/curation-cli.ts`
- Create: `test/corpus-curator.spec.ts`
- Modify: `src/cli.ts`
- Modify: `src/app.module.ts`
- Modify: `README.md`

**Interfaces:**
- `CorpusCurator.curate(input: CurationInput): CurationReport`
- `CurationInput = { pages: SitePageInput[]; assets: AssetInput[] }`
- `CurationReport = { pages: SelectedPage[]; assets: SelectedAsset[]; excluded: ExcludedItem[]; counts: Record<string, number> }`

- [x] **Step 1: Write failing tests for include/exclude policy, sensitivity flags, language separation, deduplication, and pagination classification**
- [x] **Step 2: Run `npm test -- --run test/corpus-curator.spec.ts` and verify failure**
- [x] **Step 3: Implement `CorpusCurator` with explicit policy constants and deterministic output**
- [x] **Step 4: Run the focused test and the full suite; verify pass**
- [x] **Step 5: Add a CLI mode `--mode curate` that reads the existing crawl JSONL and writes the four phase outputs**
- [x] **Step 6: Run curation against `data/site-full`; verify counts and sample records**

### Task 2: Extract and normalize text with provenance — staging implementation in progress

**Files:**
- Create: `src/extraction/extractors.ts`
- Create: `src/extraction/staging-extractor.ts`
- Create: `src/extraction/extraction.types.ts`
- Create: `test/extraction.spec.ts`
- Create: `test/staging-extractor.spec.ts`

- [x] Extract PDF text page-by-page; mark scanned/empty PDFs for OCR instead of silently dropping them.
- [x] Normalize HTML visible text while preserving headings and tables where possible.
- [x] Emit document/page provenance, language, extraction status, and `contentHash` for staging records.
- [x] Run a bounded 50-page/50-asset staging extraction and report missing files, OCR-required records, and failures.
- [x] Add report-only privacy approval state and normalized-text deduplication outputs.
- [ ] Add reporting-period/version classification and chunk-ready metadata.

### Task 3: Redaction and approval gate

**Files:**
- Create: `src/privacy/sensitivity-detector.ts`
- Create: `src/privacy/redactor.ts`
- Create: `src/privacy/privacy.types.ts`
- Create: `src/privacy/privacy-review.ts`
- Create: `test/privacy.spec.ts`

- [x] Detect personal identifiers, contact information, signatures, and shareholder/internal-person disclosures.
- [x] Produce redacted text plus an audit record; never overwrite the original.
- [x] Require an explicit `pending-review` status before an item becomes RAG-ready.
- [x] Hash normalized text by language and record duplicate groups without merging source records.
- [x] Add heuristic reporting-period candidates, provenance completeness, and correction/revision flags.
- [x] Add an explicit approval template, audit ledger, and approved-corpus release gate.
- [ ] Complete human/legal policy review, OCR confidence, and per-record decisions.

### Task 4: Chunking, embeddings, and retrieval evaluation

**Files:**
- Create: `src/rag/chunker.ts`, `src/rag/vector-store.port.ts`
- Create: `eval/questions.jsonl`, `docs/rag-evaluation.md`

- [x] Add diagnostic-only page chunks with overlap and provenance; exclude blocked extraction records.
- [x] Enable approved-corpus chunking by heading/page after the release gate is opened for the bounded PO-approved pilot.
- [x] Add a fail-closed embedding worker, deterministic test provider, and local vector-store smoke adapter after the pilot gate opened; production provider/index remains deferred.
- [ ] Add embedding/vector storage only after Tasks 1–3 are approved.
- [x] Add an evaluation-question template and fail-closed runner; human gold, retrieval execution, and metric review remain deferred.
