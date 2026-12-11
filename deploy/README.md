# Server deployment

The server artifact is a one-shot Docker worker. The host scheduler starts one
container per crawl run; the container itself does not run an in-process cron.
This prevents duplicate crawls when the deployment is scaled to more than one
replica.

Build and run a bounded smoke crawl:

```bash
docker compose -f deploy/docker-compose.yml build
docker compose -f deploy/docker-compose.yml run --rm ir-crawler \
  --mode site --max-pages 20 --delay-ms 250
```

For a full snapshot, use a separate output directory/run volume and keep the
existing data immutable. For an incremental rerun, persist the checkpoint and
lock in the same volume:

```bash
# Full snapshot
docker compose -f deploy/docker-compose.yml run --rm ir-crawler \
  --mode site --delay-ms 250 --out /app/data/runs/site-$(date +%Y%m%d%H%M%S)

# Incremental/resumable crawl
docker compose -f deploy/docker-compose.yml run --rm ir-crawler \
  --mode site --delay-ms 250 \
  --checkpoint /app/data/checkpoints/site.json \
  --resume --lock /app/data/locks/site.lock
```

The crawler sends `If-None-Match` and `If-Modified-Since` when validators are
available. A `304 Not Modified` response is counted as unchanged and does not
rewrite the page or its related links. Checkpoints are written atomically after
each attempted page, so an interrupted run can resume from the last queue
position. The file lock protects against concurrent runs on the same mounted
volume.

Schedule the one-shot command from the server's cron, systemd timer, or a
Kubernetes CronJob. Recommended cadence for IR data is every 6–12 hours for
new disclosures and a weekly reconciliation crawl. The current code performs
sequential page requests, bounded asset concurrency (1-8), URL deduplication,
bounded retries, exponential backoff, request timeouts, conditional page
refreshes, atomic checkpoints, and delay-based rate limiting. A future
multi-worker deployment must replace the local file lock with a distributed
lock (for example Redis or PostgreSQL advisory locking) before increasing page
concurrency.

The image includes Poppler and Tesseract Vietnamese data for the OCR command:

```bash
docker compose -f deploy/docker-compose.yml run --rm ir-crawler \
  --mode ocr --input /app/data/runs/full-extracted \
  --curated-dir /app/data/runs/chatbot-corpus \
  --assets-dir /app/data/assets \
  --out /app/data/runs/full-extracted-ocr
```

Do not mount production secrets into the image. The remote server, registry,
DNS/TLS, persistent volume, and scheduler credentials are deployment inputs
that are not present in this workspace.

## Free local RAG smoke test

The local open-source stack is isolated to localhost and does not require an
API key:

```powershell
docker compose -f deploy/rag-local-compose.yml up -d
docker exec ir-crawl-ollama ollama pull qwen3:0.6b
docker exec ir-crawl-ollama ollama pull bge-m3
```

Qdrant is available at `http://127.0.0.1:6333` and Ollama at
`http://127.0.0.1:11434`. These services are for local testing only; do not
publish either port directly to the Internet.
