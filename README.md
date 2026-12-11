# IR Crawl Demo

NestJS/Node.js vertical slice for collecting public BLUEMARQ investor-relations data.

## Setup

```powershell
npm install
npm run lint
npm test
npm run build
```

## Crawl metadata and selected documents

Run one category and year first:

```powershell
npm run crawl -- --year 2026 --lang vn --kind bctc --download-limit 1 --out data/smoke
```

Run all current categories without downloading documents:

```powershell
npm run crawl -- --year 2026 --lang vn --kind kinhdoanh,bctc,dhcd,quantri,batthuong,dieule --download-limit 0 --out data/all-2026
```

Output:

- `records.jsonl`: normalized metadata and source links.
- `assets/{lang}/{year}/`: downloaded documents prefixed with a SHA-256 hash.

Supported options:

- `--year 2026` or `--year 2025,2026`
- `--lang vn` or `--lang vn,en`
- `--kind bctc` or a comma-separated list of supported categories
- `--download-limit 0` to skip documents, or a positive per-target limit
- `--out data/run-name`

The crawler remains a local-file vertical slice for persistence. Server deployment is packaged with Docker and includes OCR dependencies; scheduling is intentionally delegated to the server Cron/systemd/Kubernetes CronJob. Local atomic checkpoints and a same-volume lock are implemented; PostgreSQL, Redis/BullMQ, S3/MinIO, and distributed locking/checkpointing remain follow-up increments.

## Server deployment

The server-ready artifact is a multi-stage Docker image defined in
`Dockerfile`, with a persistent data volume and OCR dependencies. It runs one
bounded crawl job per container; use the host's cron/systemd/Kubernetes
CronJob to schedule it. See [deploy/README.md](deploy/README.md). The current
workspace does not contain a remote server address, registry, DNS/TLS setup,
or deployment credentials, so the image can be built and smoke-tested here but
cannot be published remotely from this workspace.

## Chatbot corpus curation

After a site crawl, create a reviewable candidate corpus without extracting or embedding anything yet:

```powershell
npm run crawl -- --mode curate --input data/site-full --out data/chatbot-corpus
```

Outputs:

- `selected-pages.jsonl`: same-host page candidates with priority and sensitivity flags.
- `selected-assets.jsonl`: deduplicated text-document candidates with all source-page references.
- `excluded-items.jsonl`: deterministic exclusion reasons.
- `curation-report.json`: counts for review before PDF extraction/RAG ingestion.

This curation step does not call an LLM, create embeddings, or automatically approve sensitive documents. The next Tech Lead gate is privacy review and text extraction.

## Staging text extraction

After curation, run a bounded extraction smoke test. This reads only selected candidates and already-downloaded local files; it does not resume the full binary download and does not create embeddings:

```powershell
npm run crawl -- --mode extract --input data/chatbot-corpus --raw-root data/site-full --assets-dir data/site-full/assets --out data/staging-extracted --page-limit 50 --asset-limit 50
```

Outputs:

- `extracted-documents.jsonl`: normalized HTML/PDF text with page-level provenance and SHA-256 content hashes.
- `extraction-errors.jsonl`: missing local files and extraction failures.
- `extraction-report.json`: selected, processed, OCR-required, missing, and failed counts.

`extraction-failed` and `ocr-required` records remain blocked from RAG approval. The current output is a staging diagnostic only; privacy review, normalized-text deduplication, chunking, citation checks, and retrieval evaluation are still required.

For a targeted OCR rerun, pass comma-separated asset URLs with `--ocr-urls`. The batch preserves every other extraction record unchanged, which is useful when repairing a small set of scanned reports:

```powershell
npm run crawl -- --mode ocr --input data/full-extracted --curated-dir data/chatbot-corpus --assets-dir data/site-full/assets --out data/full-extracted-ocr-q3 --tesseract-path C:\path\to\tesseract.exe --pdftoppm-path C:\path\to\pdftoppm.exe --ocr-urls "https://ir.bluemarq.com/uploads/topics/report-q3.pdf"
```

The resulting OCR output must be privacy-reviewed and re-chunked before embedding. A local financial-query smoke test may use a separate `staging-only` collection; it must not be promoted to production without resolving the normal approval and privacy gates.

## Privacy review and normalized deduplication

Run the next gated phase against extraction output:

```powershell
npm run crawl -- --mode privacy --input data/staging-extracted --out data/privacy-reviewed
```

Outputs:

- `privacy-reviewed-documents.jsonl`: redacted text, sensitivity status, normalized-text hash, duplicate group, reporting-period candidates, provenance/version status, and `approvalStatus: pending-review`.
- `privacy-audit.jsonl`: review metadata and redaction counts without replacing the original extraction output.
- `privacy-report.json`: quality, privacy, duplicate, and flag counts.

No record from this phase is automatically RAG-eligible. OCR-required, failed, duplicate, version-flagged, or sensitivity-flagged records require explicit review.

## Explicit approval and release gate

Create a decision template for a human/authorized reviewer:

```powershell
npm run crawl -- --mode approval-template --input data/privacy-reviewed --out data/approval
```

After filling `approval-decisions.template.jsonl` with auditable decisions, apply it:

```powershell
npm run crawl -- --mode approve --input data/privacy-reviewed --decisions data/approval/approval-decisions.jsonl --out data/approval-release
```

Only records with an explicit approval, reviewer, timestamp, policy version, reason, valid provenance, resolved version/language, canonical duplicate status, and acceptable privacy/quality status enter `approved-corpus.jsonl`. The current template intentionally produces 65 pending and 0 approved records.

## Diagnostic-only chunking

The approved release gate is still closed, but chunk structure can be tested safely on redacted text:

```powershell
npm run crawl -- --mode chunk-dry-run --input data/privacy-reviewed --out data/diagnostic-chunks
```

This output is labeled `diagnosticOnly` and `notForEmbedding`; it excludes OCR-required and failed extraction records. It must not be exposed to the chatbot or used to create a vector index.

## Versioned release package

Build a reproducible package containing candidate data, approval evidence, diagnostic data, reports, SHA-256 checksums, and the release gate:

```powershell
npm run release
npm run release:validate
```

The package is written to `data/final-release/`:

```text
final-release/
├── release-manifest.json
├── release-blockers.json
├── checksums.sha256
├── candidate/
├── approval/
├── approved/
├── diagnostic/
├── provenance/
├── evaluation/
└── reports/
```

`release-manifest.json` is the product release contract. `embeddingAllowed` must be `true` before any vector index is created. The current bounded run is intentionally `blocked` because approval, extraction, privacy, duplicate, and version gates are unresolved.

`provenance/provenance.jsonl` and `evaluation/questions.template.jsonl` are scaffolding only. They do not represent approved evaluation results or a production index.

## Bounded RAG pilot

Select and run a deterministic pilot without downloading the full asset universe:

```powershell
npm run crawl -- --mode pilot --input data/chatbot-corpus --out data/pilot-corpus --page-limit 20 --asset-limit 0
npm run crawl -- --mode extract --input data/pilot-corpus --raw-root data/site-full --assets-dir data/site-full/assets --out data/pilot-extracted --page-limit 20 --asset-limit 0
npm run crawl -- --mode privacy --input data/pilot-extracted --out data/pilot-privacy
npm run crawl -- --mode chunk-dry-run --input data/pilot-privacy --out data/pilot-diagnostic-chunks
```

The superseded `data/pilot-release/` remains blocked. The PO-approved pilot is
`data/pilot-release-approved/`; only this release currently has
`releaseStatus: ready` and `embeddingAllowed: true`. Approval is limited to
these 20 HTML documents and does not approve the full site corpus.

## Embedding, local indexing, and evaluation gate

Run the local vertical slice against the approved pilot:

```powershell
npm run crawl -- --mode release-validate --input data/pilot-release-approved
npm run crawl -- --mode embed-test --release-dir data/pilot-release-approved --out data/pilot-embedding-test --dimensions 32 --model deterministic-test --model-version v1
npm run crawl -- --mode index-test --input data/pilot-embedding-test/embeddings.jsonl --out data/pilot-vector-index-test
npm run crawl -- --mode evaluate --release-dir data/pilot-release-approved --out data/pilot-evaluation
```

This produces 20 deterministic test vectors and a file-backed cosine-search
smoke index. `deterministic-test` is intentionally marked
`productionReady: false`; it is not a semantic embedding model and must not be
used to answer users. The evaluation report stays `not-ready` until the
template questions receive human-verified gold answers and a real retrieval
runner is connected. Production requires selecting an approved embedding
provider/model and replacing the local file adapter with PostgreSQL/pgvector
or another managed vector store.

## Full-corpus chatbot handoff

The full-corpus data-processing path is separate from later chatbot serving:

```powershell
npm run crawl -- --mode extract --input data/chatbot-corpus --raw-root data/site-full --assets-dir data/site-full/assets --out data/full-extracted --page-limit 1786 --asset-limit 802
npm run crawl -- --mode privacy --input data/full-extracted --out data/full-privacy
npm run crawl -- --mode chunk-dry-run --input data/full-privacy --out data/full-diagnostic-chunks
npm run crawl -- --mode approval-template --input data/full-privacy --out data/full-approval-pending
```

When the PO explicitly authorizes a bulk decision, create an auditable
decision for every document. The technical approval gates still apply, so
documents with OCR failures, unresolved duplicates, version conflicts, or
privacy issues become `blocked` rather than silently entering RAG:

```powershell
npm run crawl -- --mode approve-all --input data/full-privacy --out data/full-approval-bulk --reviewer product-owner --reason "PO authorized bulk approval for chatbot staging; technical gates remain enforced"
```

The current handoff package is `data/full-release/`. It contains the full
candidate, privacy, provenance, and diagnostic JSONL outputs, but is not an
approved chatbot index: 2,588 records are pending approval, 4,391 chunks are
explicitly diagnostic-only, and 713 documents remain OCR-required with 6
extraction failures. The next team may review these artifacts, but must not
embed them until the release manifest becomes ready.

For a controlled local RAG plumbing smoke test, the PO-approved subset can be
packaged separately. This excludes blocked/unresolved records and keeps
production use disabled:

```powershell
npm run crawl -- --mode rag-staging --input data/full-release-bulk-20261211-v2/approved/approved-corpus.jsonl --out data/rag-staging-20261211
npm run crawl -- --mode embed-staging --staging-dir data/rag-staging-20261211 --out data/rag-staging-embedding-20261211 --dimensions 32 --model deterministic-test --model-version v1
npm run crawl -- --mode index-test --input data/rag-staging-embedding-20261211/embeddings.jsonl --out data/rag-staging-index-20261211
```

This is a staging-only index: the deterministic provider is not semantic and
`productionReady=false`. A real embedding provider and a managed vector store
must be configured before serving chatbot traffic.

For the free local semantic RAG smoke test, use Ollama + Qdrant:

```powershell
npm run crawl -- --mode embed-ollama-staging --staging-dir data/rag-staging-20261211 --out data/rag-ollama-embedding-20261211 --model bge-m3 --model-version ollama-local-2026-12-11 --batch-size 16 --parallelism 4
npm run crawl -- --mode index-qdrant --input data/rag-ollama-embedding-20261211/embeddings.jsonl --out data/rag-qdrant-semantic-20261211 --collection ir_crawl_staging_semantic --qdrant-url http://127.0.0.1:6333 --batch-size 128
npm run crawl -- --mode query-local --query "Chủ tịch HĐQT là ai?" --collection ir_crawl_staging_semantic --embed-model bge-m3 --chat-model qwen3:0.6b --out data/rag-local-query-20261211
```

The semantic smoke test completed with 2,542 chunks at 1,024 dimensions and
returned Ông Bùi Ngọc Đức from `https://ir.bluemarq.com/ban-lanh-dao`. It is
still explicitly local/staging (`productionReady=false`); the full release
remains governed by its approval and OCR gates.

To expose the local RAG flow through a bounded HTTP API instead of invoking the
CLI per request:

```powershell
$env:RAG_MAX_CONCURRENCY = "2"
$env:RAG_MAX_QUEUE = "32"
npm run rag:server
```

The API exposes `GET /healthz` and `POST /query`. It has an in-process cache,
bounded concurrency, a bounded queue, request-size validation, and returns 429
when the queue is full. Use Redis/external cache, authentication, metrics, and
multiple GPU-backed model replicas before public production traffic.
