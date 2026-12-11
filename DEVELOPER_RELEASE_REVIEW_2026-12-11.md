# Developer Review: Release Pipeline

Date: 2026-12-11
Scope: release command, manifest/checksum validation, approval gate, approved chunking, and tests.
Mode: read-only source review; no production code or pipeline data was changed.

## Executive summary

| Severity | Count |
|---|---:|
| High | 2 |
| Medium | 6 |
| Low | 0 |

Recommendation: **CONDITIONAL / do not enable embedding**.

The implementation is a useful bounded-staging prototype, but the release validator is currently an integrity check for the artifact entries it happens to read, not a complete release gate. The current repository release is correctly marked blocked, but `npm run release:validate` still exits successfully and reports `valid: true`.

Verification performed:

- `npm run lint`: pass.
- `npm test -- --reporter=dot`: 18 files, 33 tests passed.
- `npm run build`: pass.
- `npm run release:validate`: exit 0, `{ "valid": true, "issues": [] }` for a manifest with `releaseStatus: blocked`, `embeddingAllowed: false`, and `approved: 0`.
- Git history/blame unavailable because `C:\Projects\ir-crawl-demo` is not a Git repository.

## Findings

### H-1 — Release validation does not validate checksums or release readiness

Files: `src/release/release-package.ts:130-146`, `src/release/release-package.ts:92`

`validateReleasePackage()` verifies only the SHA-256 and byte count stored in each manifest artifact. It never reads `checksums.sha256`, never checks the manifest itself, and does not verify that the manifest counts, blockers, approval ledger, approved corpus, and chunk output agree with one another.

The current `release:validate` command therefore returns success for a blocked release. This is ambiguous for CI/operators: a green command can be interpreted as “ready for embedding” even though the manifest says the opposite.

Concrete patch proposal:

1. Parse `checksums.sha256` and require an exact one-to-one match with `manifest.artifacts` (path, hash, no duplicate paths, no extra lines).
2. Validate every artifact path is relative and remains under the release directory.
3. Recompute and validate manifest invariants: `releaseStatus`, `embeddingAllowed`, `blockers`, approval counts, approved-corpus record count, and approved-chunk count.
4. Validate the release manifest and checksum file through a detached self-check or a canonical manifest hash recorded outside the files being hashed.
5. Expose `--integrity-only` versus `--require-ready`; make the normal `release:validate` fail non-zero when the caller requires a releasable package and the gate is blocked.

Acceptance tests to add:

- modifying `checksums.sha256` fails validation;
- adding/removing/reordering a checksum line fails validation;
- a blocked package is distinguishable from a ready package and the strict command exits non-zero;
- manifest count/status inconsistency fails validation.

### H-2 — Release gate trusts aggregate reports and two mutable record flags

Files: `src/release/release-package.ts:45-50`, `src/release/release-package.ts:108-118`, `src/rag/chunker.ts:99-123`

`collectBlockers()` uses aggregate JSON reports for most gates. `buildApprovedChunks()` checks only `approvalStatus === 'approved'` and `ragEligible === true`. It does not re-check `status`, `qualityStatus`, `privacyStatus`, `duplicateOf`, `versionStatus`, `provenanceStatus`, `languageStatus`, or source provenance for each approved record.

If a stale or manually edited report says there are no blockers, a record carrying the two approval flags can be chunked despite unresolved OCR, duplicate, version, privacy, or provenance conditions. The approval function has stronger checks, but the release boundary must fail closed independently of mutable summary reports.

Concrete patch proposal:

1. Read and schema-validate `approved-corpus.jsonl` and `approval-ledger.jsonl` inside the release builder.
2. Recompute approval counts and blocker counts from records; do not trust report counters as authoritative.
3. Require every approved record to satisfy all gates: extracted, quality-ready, privacy clear or explicitly redacted-approved, canonical duplicate, resolved version/language, complete provenance, and auditable approval metadata.
4. Require exact set equality between approved-corpus IDs and approved ledger IDs marked approved.
5. Make `buildApprovedChunks()` reject any record that does not satisfy the complete approved-document contract.

Acceptance tests to add:

- approved flag plus `status: ocr-required` is rejected;
- approved flag plus `duplicateOf`, `versionStatus: needs-review`, privacy review, or incomplete provenance is rejected;
- altered summary counts are detected;
- an unknown or missing ledger decision blocks release.

### M-1 — Extraction report path is implicit and can use the wrong run

Files: `src/release/release-package.ts:48`, `src/cli.ts:122-137`

The release input has no `extractionDirectory`; it derives it as `privacyDirectory/../staging-extracted`. A custom privacy output directory, a different staging run, or a stale sibling directory can make release validation read the wrong extraction report.

Concrete patch proposal:

- Add required `extractionDirectory` to `ReleasePackageInput`.
- Add `--extraction-dir` to the release command.
- Record the extraction report hash/run ID in the manifest and fail if the expected report is missing.

### M-2 — Release output is not atomic and stale files are not removed

Files: `src/release/release-package.ts:52`, `src/release/release-package.ts:90-92`

The builder writes directly into the target directory and never clears or stages it. A failed run can leave a partial package. A later blocked run can also leave `approved/approved-chunks.jsonl` from an earlier ready run, even though it is no longer listed in the new manifest.

Concrete patch proposal:

- Build into a unique sibling temporary directory.
- Require the target to be absent or create a backup/explicit replacement policy.
- Write and validate all artifacts, manifest, blockers, and checksums in the temporary directory.
- Rename the temporary directory atomically only after validation succeeds.
- Add a test proving a failed build cannot be mistaken for a valid release and stale approved files are absent.

### M-3 — Missing source artifacts are silently omitted

File: `src/release/release-package.ts:96-106`

`addArtifact()` catches every `stat()` error and returns. This hides missing approval reports, candidate data, diagnostics, and other required inputs. Optional and required artifacts are not distinguished.

Concrete patch proposal:

- Make required artifacts fail with a named error.
- Allow omission only for explicitly optional artifacts.
- Add expected artifact names to the manifest contract and test missing each one.

### M-4 — The package is not reproducible despite the README claim

Files: `src/release/release-package.ts:51`, `src/release/release-package.ts:73`, `src/rag/chunker.ts:116`, `README.md:120-141`

`releaseId` and `generatedAt` use the current clock. Approved chunk IDs include the generated release ID. Two runs over the same input therefore produce different release IDs, chunk IDs, and manifests. This conflicts with the documented “reproducible package” wording.

Concrete patch proposal:

- Derive a canonical input digest from sorted input hashes and policy/pipeline versions, or accept an explicit release ID.
- Keep `generatedAt` as metadata but exclude it from deterministic artifact identity, or provide a canonical manifest form for comparison.
- Add a repeat-build test asserting identical data artifacts and stable IDs for identical inputs.

### M-5 — Approved chunk provenance is incomplete for the stated RAG contract

File: `src/rag/chunker.ts:115-119`; types: `src/extraction/extraction.types.ts:15-31`

Approved chunks contain URL, page number, reporting-period candidates, version label, and hashes, but omit fields needed to fully explain the source and extraction: file URL, source type/mime type, source binary hash, normalized text hash, extraction method/parser version, retrieved time, section title/path, approval ledger reference, and redaction policy status. The extraction type does not currently carry several of these fields, so the release cannot manufacture them later.

Concrete patch proposal:

- Extend extraction/document metadata with source binary hash, file URL, MIME type, retrieved time, parser version, publication/reporting metadata, and redaction policy version.
- Add those fields to `approved-chunks.jsonl` and `provenance.jsonl`.
- Validate the invariant `chunk -> document -> source URL/file/page -> source hash -> approval decision`.

### M-6 — Chunk size is called tokens but is only whitespace-word counting

Files: `src/rag/chunker.ts:69-70`, `src/rag/chunker.ts:111-112`

`maxTokens` is implemented with `split(/\s+/)`. Vietnamese punctuation, URLs, tables, and languages without whitespace can produce a very different model-token count, so the configured context limit is not enforced. The current tests use a short whitespace-separated fixture and do not detect this.

Concrete patch proposal:

- Use the selected embedding/model tokenizer, or rename the option to `maxWords` and add a model-token validation step before embedding.
- Add fixtures for Vietnamese diacritics, punctuation-heavy financial tables, URLs, and no-whitespace text.
- Reject or split any final chunk above the model context limit.

## Test coverage gaps

The current 33 passing tests cover the happy path for approval, one unknown-document failure, blocked release artifact hashing, and one post-build artifact mutation. They do not cover:

- checksum-file tampering or checksum/manifest set equality;
- ready release creation with approved corpus and approved chunks;
- missing required artifact behavior;
- stale output and atomic failure behavior;
- deterministic/repeatable release IDs and chunk IDs;
- per-record release gates for OCR, privacy, duplicate, version, language, and provenance;
- complete approved-chunk provenance/schema;
- CLI unknown options, `--help`, invalid mode, NaN/negative numeric values, and missing release inputs;
- strict distinction between integrity validation and release readiness.

## Suggested patch order

1. Implement strict schema/per-record validation at the release boundary (H-2).
2. Fix checksum/manifest validation and strict readiness exit semantics (H-1).
3. Make artifact creation required/atomic and eliminate stale output (M-2, M-3).
4. Make extraction input explicit and extend provenance (M-1, M-5).
5. Define reproducibility and fix chunk token accounting (M-4, M-6).
6. Add the negative and ready-release acceptance tests before enabling embeddings.

## Final decision

The source is suitable for continued bounded staging. It is **not ready for a production RAG release or embedding** until H-1 and H-2 are fixed and the missing acceptance tests pass. No code was changed during this review.
