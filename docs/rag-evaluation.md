# RAG evaluation and indexing contract

The current release pipeline is RAG-first. It does not fine-tune factual IR
content into model weights.

## Input contract

Only a package with both `releaseStatus: "ready"` and
`embeddingAllowed: true` may be passed to the embedding worker. The worker
reads only `approved/approved-chunks.jsonl`; candidate, diagnostic, pending,
blocked, or rejected records are not index inputs.

Each embedding record retains:

- release, chunk, and document identifiers;
- source URL, language, and page number;
- chunk text hash;
- provider/model/version and vector dimensions;
- `productionReady` and `indexEligible` markers.

## Local smoke path

`deterministic-test` provides repeatable vectors for pipeline and provenance
tests only. It does not encode semantic similarity. The local file vector store
is likewise a smoke-test adapter and is not a production serving component.

## Evaluation gate

`evaluation/questions.template.jsonl` is a question scaffold. The evaluation
runner intentionally reports `not-ready` and emits no scores until each item
has a human-approved expected answer, gold source/chunk labels, reviewer, and
review timestamp, and a retrieval runner is connected. This prevents fake
recall or MRR numbers from being presented as model quality.

## Production next increment

1. Choose and configure a real embedding provider and pin its model/version.
2. Obtain human gold for at least the agreed evaluation set, covering finance,
   disclosures, governance, bilingual queries, dates/version ambiguity, and
   abstention when the answer is absent.
3. Implement the PostgreSQL + pgvector (or approved equivalent) adapter with
   release/model isolation and source citation metadata.
4. Run retrieval evaluation, review failures, then promote an immutable
   production index only if the release and evaluation gates pass.
