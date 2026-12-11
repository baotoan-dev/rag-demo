# Chatbot Data Pipeline Specification

## Goal

Transform the existing full-site crawl into a reviewable, provenance-preserving corpus candidate for a BLUEMARQ investor-relations chatbot.

## Tech Lead decisions

- The first chatbot release uses retrieval-augmented generation (RAG); factual IR content is not fine-tuned into model weights.
- Only same-host public content is considered an authoritative source. External links are related references, not training sources.
- Pages and assets are selected by policy before text extraction, OCR, chunking, or embeddings.
- Original source URL, page URL, language, publication date when available, crawl timestamp, and SHA-256 are mandatory provenance fields.
- Suspected personal or confidential data is flagged for redaction/review and is not training-eligible by default.
- Vietnamese and English sources remain separate records; translation is a later explicit transformation, never silent replacement.

## Candidate policy

Include as primary content:

- `/cong-bo-thong-tin` and `/information-disclosure` pages and their detail pages.
- Financial information, annual reports, financial statements, shareholder meetings, governance, leadership, events/news, and credit-rating pages.
- Same-host PDF/Office documents referenced by those pages.

Include as contextual content with lower priority:

- Homepage, company introduction, partners, contact, privacy policy, and static corporate pages.

Exclude from chatbot knowledge:

- CSS, JavaScript, fonts, images, video, archives, duplicate navigation/footer pages, search results, and external domains.
- Documents or pages flagged for likely personal data until redaction/review is complete.

## Phase outputs

- `selected-pages.jsonl`: page candidates with role, priority, language, URL, and provenance.
- `selected-assets.jsonl`: document candidates with source page references, extension, and sensitivity flags.
- `excluded-items.jsonl`: deterministic exclusion reason for every excluded page/asset.
- `curation-report.json`: counts by role, language, extension, and sensitivity.
- `extracted-documents.jsonl`: staging-only normalized HTML/PDF text with page-level provenance and content hashes.
- `extraction-errors.jsonl` and `extraction-report.json`: missing-local-file, OCR-required, and extraction-failure diagnostics.
- `privacy-reviewed-documents.jsonl`, `privacy-audit.jsonl`, and `privacy-report.json`: report-only PII redaction, quality status, normalized-text deduplication, reporting-period/version candidates, provenance state, and explicit approval state.
- `approval-decisions.template.jsonl`, `approval-ledger.jsonl`, `approval-report.json`, and `approved-corpus.jsonl`: explicit reviewer decision and release gate; only the last output is eligible input for later chunking.
- `diagnostic-chunks.jsonl` and `chunk-report.json`: redacted-text chunking smoke test only; explicitly not approved and not for embedding.

## AI Engineer Review

The AI Engineer reviewed the current corpus and approved the following implementation gates:

- `trainingEligible` is only a preliminary candidate flag; it is not approval for production embedding.
- Keep official disclosures, financial/annual/governance reports, shareholder-meeting material, charter/regulations, leadership, company context, and original files for citation.
- Exclude navigation/footer boilerplate, search/pagination pages, CSS/JS/media, external links, broken documents, and low-quality OCR from embeddings.
- Deduplicate by canonical URL, file SHA-256, normalized-text hash, and later SimHash/MinHash for near duplicates. Preserve reporting period and version; never merge different quarters, years, or corrections blindly.
- Detect and redact personal identifiers, signatures, bank/account identifiers, addresses, and individual shareholder/internal-person disclosures. Keep originals under controlled storage for audit, never overwrite them.
- Keep Vietnamese and English documents separate by metadata/index filter; do not silently combine bilingual copies into one chunk.
- Extract with HTML main-content parsing, PDF text extraction, and OCR fallback. Store `extractionMethod` and `ocrConfidence`.
- Chunk by heading/page/table at roughly 500–800 tokens with 50–100 token overlap, preserving `documentId`, `sourceUrl`, `fileUrl`, `pageNumber`, `sectionTitle`, `reportingPeriod`, `version`, `sha256`, `piiStatus`, and `qualityStatus`.
- Start with a staging index and an evaluation set of 50–100 questions covering finance, governance, shareholders, history, bilingual queries, and no-answer/refusal cases. Measure Recall@k, MRR/nDCG, citation accuracy, and answer faithfulness before production.

### Embedding gate

A document/chunk can enter the staging vector index only when its approved source, download, extraction quality, language, deduplication, PII status, required provenance, and OCR confidence checks pass, and it is not marked `needs-review`.
