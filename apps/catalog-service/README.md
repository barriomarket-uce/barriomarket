# catalog-service

Published stores, menus and products (REQ-06). They are edited in Strapi
([`apps/catalog-cms`](../catalog-cms/README.md)); this service reads them, keeps copies in Redis and serves them
through Kong, and to other services by gRPC. Node 22 and TypeScript. The decisions are in
[ADR-018](../../docs/adr/ADR-018-strapi-catalogo.md).

## API

Contracts: [`openapi.yaml`](openapi.yaml) and
[`catalog.proto`](../../libs/contracts/proto/barriomarket/catalog/v1/catalog.proto).

| Request | Access |
|---|---|
| `GET /api/v1/stores` | Token, any role |
| `GET /api/v1/stores/{slug}` | Token, any role |
| `GET /api/v1/stores/{slug}/menu` | Token, any role |
| `GET /api/v1/products/{sku}` | Token, any role |
| `GET /api/v1/catalog/photos/{file}` | Public: an `img` element does not send the token |
| gRPC `CatalogService/GetStoreProducts` | Only inside the cluster |
| `POST /internal/catalog/changes` | Only inside the cluster, signed by Strapi |

- `open` and `opensAt` are calculated for each answer, in the time of continental Ecuador (UTC−5 all year).
- Stores that are not published do not appear, nor products without a published category and store. Sold out
  products do, with `available: false`.
- Prices are text with 2 decimals.

## Cache

| Key | Content | Expires |
|---|---|---|
| `catalog:version` | Random id of the current version | 60 s |
| `catalog:stores` | The list, the store of each SKU and the names of the photos | 24 h |
| `catalog:{tenantId}` | One store with its menu | 24 h |

A copy is current only while its version is the one of `catalog:version`.

- **A change in Strapi** sends a signed notice, which deletes the version. The next request reads Strapi again.
- **A read that started before the notice** does not save: a Lua script checks the version when it saves.
- **A lost notice** is covered by the 60 seconds.
- **Strapi down or not answering:** the last copy is served. Only the first request waits, 2 seconds at most; then the
  service tries again every second in the background. Without a copy, `503`.
- **Redis down or not answering:** Strapi is read directly. Requests that arrive together share the read.

A photo is not in Redis. With Strapi down, a photo that the browser does not have answers `503`.

## Configuration

| Variable | Value |
|---|---|
| `REDIS_ADDR` | `host:port` |
| `STRAPI_URL` | Address of Strapi |
| `CATALOG_READ_TOKEN` | Token of the API of Strapi, 32 characters or more. The same one as in `catalog-cms` |
| `CATALOG_NOTICE_KEY` | Key of the change notices, 32 characters or more. The same one as in `catalog-cms` |
| `HTTP_PORT`, `GRPC_PORT` | `8080` and `9090` |
| `LOG_LEVEL` | `info` |

In AWS, the two secrets are in the Secret `catalog-link`, which `scripts/academy/up.sh` creates once.

## Health and metrics

- `/health/live` and `/health/ready` do not look at Strapi or Redis: the service answers without any of them, and it
  starts before Strapi.
- `/metrics` has `http_server_requests_seconds` and `grpc_server_requests_seconds`, and:

| Metric | Meaning |
|---|---|
| `catalog_cache_reads_total{result}` | `hit`, `miss`, `direct` (without Redis), `stale` (old copy) or `unavailable` |
| `catalog_dependency_up{dependency}` | `strapi` and `redis`: 1 or 0, as in the last use |
| `catalog_change_notices_total{result}` | `applied`, `rejected` (signature) or `failed` (Redis) |

## Develop

```powershell
npx nx run catalog-service:test              # rules, cache and API against openapi.yaml
npx nx run catalog-service:integration-test  # real Redis and a simulated Strapi. Needs Docker
npx nx run catalog-service:generate          # after a change in catalog.proto
npx nx run catalog-service:docker-build
```

With Docker Compose, it listens on `http://localhost:8087` (gRPC on 9091), and behind Kong on
`http://localhost:8088`:

```powershell
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps up -d --build --wait redis catalog-cms catalog-service
```

| Folder | Content |
|---|---|
| `src/domain` | Opening hours, prices, and what is published. It imports nothing else; `src/boundaries.spec.ts` checks it |
| `src/ports` | What the use cases need from outside |
| `src/app` | Reads with the cache, and their failures |
| `src/adapters` | HTTP, gRPC, Redis, Strapi and metrics. `grpc/generated` is generated code |

The time from a change in Strapi to the API is measured with `npx nx run e2e-tests:catalog-freshness`
([README](../e2e-tests/README.md)).
