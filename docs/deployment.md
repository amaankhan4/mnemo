# Deploying Mnemo

Mnemo ships a single-host production stack in [`docker-compose.prod.yml`](../docker-compose.prod.yml).
One Docker host runs the API, the Celery worker, the Celery beat dispatcher, PostgreSQL 17 with
pgvector, Redis, and a Caddy web container that serves the built React app and terminates HTTPS.
Original files live in an external S3-compatible bucket.

```
Internet -- 80/443 --> web (Caddy: TLS, static React app, reverse proxy /api and /health)
                          |
                          +--> api (uvicorn :8000) --+--> db (PostgreSQL 17 + pgvector)
                          |                          +--> external S3-compatible bucket
                          +--> worker + beat ----------> redis, db, external bucket
```

Only `web` publishes host ports. PostgreSQL, Redis and the API are reachable only on the internal
Compose network.

## 1. Prerequisites

- A Linux host with Docker Engine and the Compose plugin (`docker compose version` >= 2.24).
- A domain name whose DNS `A` (and optionally `AAAA`) record points at the host **before** the first
  start, so Caddy can obtain a Let's Encrypt certificate. Inbound 80/tcp, 443/tcp and 443/udp must
  be reachable.
- An existing S3-compatible bucket and credentials with read/write access to it. The application
  does not create buckets.
  - **Cloudflare R2** (recommended for a small cloud deployment): create a bucket, then an R2 API
    token scoped to "Object Read & Write" on that bucket. Use
    `OBJECT_STORAGE_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `OBJECT_STORAGE_REGION=auto`
    and the token's access key id / secret.
  - **Backblaze B2, Wasabi, MinIO, AWS S3**: use the bucket's S3 endpoint, region and key pair.
- Roughly 2 vCPU / 4 GB RAM / 25+ GB disk for a small deployment. Expect the API at ~250-400 MB RSS
  and the worker at ~350-500 MB once the ONNX embedding model is loaded, plus PostgreSQL, Redis and
  the OS. Disk use stays small because original files live in object storage; images, logs and
  PostgreSQL are the main consumers.

## 2. Configure

```bash
cp .env.production.example .env.production
# edit .env.production and replace every placeholder
chmod 600 .env.production
```

Required values (Compose refuses to start when any is unset or empty):

| Variable | Notes |
| --- | --- |
| `MNEMO_DOMAIN` | Public hostname, e.g. `mnemo.example.com`. |
| `SECRET_KEY` | At least 32 random characters (`openssl rand -hex 32`). The app refuses to start in production with the development secret or a shorter key. |
| `POSTGRES_PASSWORD` | URL-safe characters only, e.g. `openssl rand -hex 24`; it is embedded in `DATABASE_URL`. |
| `OBJECT_STORAGE_ENDPOINT` | S3 API endpoint URL reachable from the containers. |
| `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY` | Bucket-scoped credentials. |
| `OBJECT_STORAGE_BUCKET` | Existing bucket name. |

Optional settings (defaults in `.env.production.example`):

- `OBJECT_STORAGE_REGION` - `us-east-1` by default; use `auto` for Cloudflare R2.
- `MAX_UPLOAD_MB` (50) - upload limit enforced by the API.
- `UPLOAD_BODY_LIMIT` (`64MB`) - Caddy request body cap for the upload route. Keep it above
  `MAX_UPLOAD_MB` plus multipart overhead.
- `WORKER_CONCURRENCY` (1) - each worker process loads its own copy of the embedding model.
- `DEPLOYMENT_MODE` (`self_hosted`, or `cloud`), token lifetimes, `JOB_LEASE_MINUTES`.
- `CORS_ORIGINS` - empty by default. The frontend and API share an origin through Caddy, so CORS is
  not needed. Set it only if you host the frontend on a different origin.
- `WEB_HTTP_PORT` / `WEB_HTTPS_PORT` (80 / 443) - host ports published by `web`. Intended for local
  trials; the automatic HTTP-to-HTTPS redirect always targets the standard HTTPS port.
- `EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS` - leave at the defaults unless you are also writing a
  migration for the new vector dimension and re-embedding existing chunks.

## 3. First deploy

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.production ps
```

What happens on `up -d --build`:

1. Images are built: the backend image (used by `migrate`, `api`, `worker` and `beat`) installs the
   Python package and bakes the configured ONNX embedding model into the image; the frontend image
   builds the React app with Vite and serves it from Caddy.
2. `migrate` runs `alembic upgrade head` once (creates the `vector` extension, schema and HNSW index)
   and exits successfully. `api`, `worker` and `beat` wait for it.
3. `api` starts and becomes healthy when `/health/ready` can reach PostgreSQL.
4. `web` starts once `api` is healthy, obtains a certificate for `MNEMO_DOMAIN`, and begins serving.
5. `worker` consumes processing jobs; `beat` sweeps pending and expired jobs every 60 seconds.

Verify:

```bash
curl -fsS https://mnemo.example.com/health          # {"status":"ok"}
curl -fsS https://mnemo.example.com/health/ready    # {"status":"ready"}
```

Open `https://mnemo.example.com`, register, create a workspace, and upload a document. Uploads
return `202 Accepted` immediately; the document stays `pending` until the next beat sweep (up to
about 60 seconds) dispatches it to the worker, which extracts, chunks and embeds it.

The default embedding model is baked into the backend image at build time (the build downloads
~65 MB from Hugging Face once). Production does not need Hugging Face access at runtime. If you set
a different `EMBEDDING_MODEL` at runtime, that model is downloaded into the container on first use
and is not persisted across container recreation.

## 4. Upgrades

```bash
git pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Changed images are rebuilt and recreated; `migrate` runs `alembic upgrade head` before the API,
worker and beat containers restart. Then check `docker compose ... ps` and the logs.

To roll back, check out the previous commit and run the same command. Migrations are forward-only:
if a migration must be undone, restore the database from a backup taken before the upgrade.

## 5. Operations

- **Logs** (Docker `json-file`, 10 MB x 5 files per container):
  ```bash
  docker compose -f docker-compose.prod.yml --env-file .env.production logs -f api worker beat web
  ```
  Caddy discards access logs by design; the API and Celery logs are the source of request/job
  information. No secrets are logged by the API.
- **Health**: `web` has a container-local liveness endpoint (`127.0.0.1:8081/health/live`); `api`
  healthchecks call `/health/ready` (PostgreSQL connectivity); `db` uses `pg_isready`; `redis` uses
  `PING`. `worker` and `beat` rely on their restart policy and have no container healthcheck.
- **Restart one service**: `docker compose ... restart worker`.
- **Redis** is intentionally non-persistent and capped at 128 MB with `noeviction`. The Postgres
  `processing_jobs` ledger is the source of truth: if Redis restarts and loses queued messages, the
  next beat sweep re-enqueues pending jobs. `noeviction` makes a full Redis reject new messages
  rather than silently dropping queued job ids.
- **Scaling**: keep `beat` at exactly one instance (it is the dispatcher). `worker` concurrency
  defaults to 1 to bound memory on a 4 GB host; raise `WORKER_CONCURRENCY` only with RAM headroom,
  because each worker process loads its own embedding model.
- **Container recreation**: the embedding model cache lives inside the image (`/models`). A model
  downloaded at runtime because of an `EMBEDDING_MODEL` override is lost when the container is
  recreated and will be fetched again on first use.

## 6. Backups

Two data stores matter:

1. **PostgreSQL** - users, workspaces, document metadata, extracted text, chunks and embeddings. Use
   the bundled script from the repository root (requires `bash`: a Linux shell, or Git Bash/WSL):
   ```bash
   COMPOSE_ENV_FILE=.env.production deploy/backup.sh /var/backups/mnemo
   ```
   It writes `mnemo-<UTC timestamp>.dump` (custom format, compressed), verifies the archive with
   `pg_restore --list`, and writes a `.sha256` sidecar. Set `BACKUP_RETENTION_DAYS=14` to prune older
   backups in that directory. Schedule it with cron and copy backups off-host, encrypted. Example
   cron entry (daily 03:15 UTC):
   ```cron
   15 3 * * * cd /opt/mnemo && COMPOSE_ENV_FILE=.env.production BACKUP_RETENTION_DAYS=14 deploy/backup.sh /var/backups/mnemo >> /var/log/mnemo-backup.log 2>&1
   ```
2. **Object storage** - original uploaded files. Enable provider versioning/retention (for example
   R2 object versioning) or replicate the bucket. These bytes are not in the Postgres dump.

Caddy certificates and the Redis queue are disposable and not backed up.

### Restore rehearsal

Restore an archive into a separate database while production keeps running:

```bash
COMPOSE_ENV_FILE=.env.production deploy/restore.sh /var/backups/mnemo/mnemo-<timestamp>.dump mnemo_restore_check
# inspect, then drop the rehearsal database
docker compose -f docker-compose.prod.yml --env-file .env.production exec db \
  dropdb -U mnemo mnemo_restore_check
```

`restore.sh` verifies the `.sha256` sidecar when present, confirms the archive is readable, refuses
to overwrite the live `POSTGRES_DB` unless `CONFIRM_RESTORE=yes`, and restores inside a single
transaction.

## 7. Restore (production)

1. Take a safety backup first if the database is still reachable.
2. Stop the writers, keeping `db` and `redis` running:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production stop api worker beat web
   ```
3. Restore the archive:
   ```bash
   COMPOSE_ENV_FILE=.env.production CONFIRM_RESTORE=yes \
     deploy/restore.sh /var/backups/mnemo/mnemo-<timestamp>.dump
   ```
4. If the restored schema revision printed by the script is behind the current head, run the
   migration job:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production run --rm migrate
   ```
5. Start the stack and verify:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production up -d
   ```
   Check `/health/ready`, then log in and search.

On a new host, copy `.env.production` (or at least the `POSTGRES_*` settings and the object-storage
credentials). Keeping the same `SECRET_KEY` only matters for access tokens issued in the last 15
minutes; users can simply log in again otherwise.

## 8. Co-hosting with other apps on one host

This stack expects to own host ports 80 and 443 for its Caddy edge. Do not start a second project
that also binds 80/443 on the same machine - for example the CronPulse production stack. Running
Mnemo and another app on one VPS requires consolidating onto a single edge proxy that routes each
domain to the right container over a shared Docker network. That co-hosting setup is not wired in
this repository yet; until it is, give each stack its own host or its own public IP. Changing
`WEB_HTTP_PORT`/`WEB_HTTPS_PORT` moves the published ports for a trial but does not make a second
Caddy able to obtain certificates behind another proxy.

## 9. Local trial of the production stack

To try the production Compose file on a workstation without a real domain:

- Set `MNEMO_DOMAIN=localhost` (Caddy uses its internal CA instead of Let's Encrypt).
- Set `WEB_HTTP_PORT=8080` and `WEB_HTTPS_PORT=8443` so it does not collide with local servers or
  another stack. Open `https://localhost:8443` directly (the HTTP-to-HTTPS redirect assumes the
  standard ports) and use `curl -k` because the internal CA is not trusted by your system.
- Point `OBJECT_STORAGE_ENDPOINT` at an existing S3-compatible server reachable **from inside the
  containers**. `localhost` inside a container is the container itself; on Docker Desktop use
  `http://host.docker.internal:9000`, on Linux use the host's Docker bridge address (`172.17.0.1`)
  or a container on a shared Docker network.

## 10. Troubleshooting

- **Certificate errors in `web` logs**: DNS for `MNEMO_DOMAIN` does not resolve to the host yet, or
  80/443 are blocked by the firewall/cloud security group.
- **`SECRET_KEY must be set to at least 32 random characters`**: `APP_ENV=production` is active and
  `SECRET_KEY` is missing, too short, or still the development default.
- **Uploads return `500`**: the API or worker cannot reach the bucket. Check the endpoint URL,
  credentials, region, bucket name, and that the bucket exists (boto3 errors appear in `api`/`worker`
  logs). Remember the endpoint must be reachable from inside the containers.
- **Upload returns `413`**: either Caddy's `UPLOAD_BODY_LIMIT` (plain 413 before the request reaches
  the API) or the API's `MAX_UPLOAD_MB` (JSON error envelope with code `FILE_TOO_LARGE`).
- **Documents stay `pending`**: check that `beat` and `worker` are running. The dispatcher sweeps
  every 60 seconds, so allow up to a minute before investigating; `beat` logs show dispatches and
  `worker` logs show extraction/embedding errors.
- **Semantic or hybrid search returns `500`**: the embedding provider failed to load or run in the
  API container (for example a runtime-downloaded custom model could not reach Hugging Face, or the
  container ran out of memory). Keyword search does not use embeddings and still works; check the
  `api` logs.
