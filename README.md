# BarrioMarket — LocalDelivery Engine

Multi-tenant last-mile delivery platform for local merchants in Ecuador. Final project for the Distributed Programming course (UCE).

The system is made up of 13 services organized by Bounded Context (DDD), with hexagonal architecture in every service, domain events on Kafka (`order-ready-topic`, `order-events`, `fleet-events`, `tenant-events`, `inventory-events`, `payment-events`) and CQRS with a Transactional Outbox in Core Order. The scope was reduced from 16 services in [ADR-016](docs/adr/ADR-016-recorte-13-servicios.md): SRI electronic invoicing, `merchant-ops-service` and `bff-graphql` are out. QA and PROD are deployed ephemerally on AWS Academy Learner Lab; day-to-day development runs locally with Docker Compose.

- Technical design: [`docs/architecture-proposal.md`](docs/architecture-proposal.md) (BM-ARCH-PROP-001; what gets built is Chapter 13 and Annex C).
- Requirements: [`docs/requirements.md`](docs/requirements.md) (REQ-01 … REQ-25).
- Progress status: [`docs/PROGRESS.md`](docs/PROGRESS.md).
- Architecture decisions: [`docs/adr/`](docs/adr/README.md).
- Active sprint: [`docs/planning/sprint-4.md`](docs/planning/sprint-4.md).

| Language | Services |
|---|---|
| Java 21 + Spring Boot | `auth-tenant-service`, `order-command-service`, `order-query-service`, `payment-service`, `inventory-service` |
| Go 1.27 | `fleet-dispatch-engine`, `tracking-service` |
| Node 22 + TypeScript | `catalog-service` (with Strapi) |
| Python 3.12 | `notification-service`*, `reporting-service`* (GraphQL), `ai-vision-service`* |
| Off the shelf | Kong (API gateway), `n8n-orchestrator`* |

\* Not built yet.

## Monorepo structure

Polyglot [Nx](https://nx.dev) monorepo (Java, Go, TypeScript and Python).

```text
barriomarket/
├── nx.json                 # targetDefaults, namedInputs, Nx plugins
├── package.json            # Nx, plugins and JS tooling
├── go.work                 # multi-module Go workspace
├── apps/                   # microservices and clients (one per folder)
├── libs/
│   └── contracts/
│       ├── proto/          # gRPC contracts (.proto + buf)
│       ├── avro/           # Kafka event schemas
│       ├── graphql/        # GraphQL schemas
│       └── mqtt/           # JSON Schemas for MQTT topics
├── infra/
│   ├── terraform/          # AWS Academy persistent and ephemeral stacks
│   ├── helm/               # generic bm-service chart and values
│   ├── k8s/                # in-cluster platform manifests
│   ├── sql/                # per-service schemas and roles (bm-schemas.sql)
│   └── k6/                 # load test scenarios
├── deploy/compose/         # local environment with Docker Compose
├── scripts/academy/        # bootstrap.sh, up.sh, down.sh, cost-meter.sh
├── tools/                  # custom Nx generators
└── docs/
    ├── adr/                # Architecture Decision Records
    └── evidence/           # evidence index (EVIDENCE.md)
```

## Requirements

| Tool | Version | Pinned in |
|---|---|---|
| Node.js | 22 | `.nvmrc` |
| Java (JDK) | 21 | `.java-version` |
| Go | 1.27 | `go.work` |
| Python | 3.12 | `.python-version` |
| Docker (with Compose v2) | recent | — |
| Git | ≥ 2.40 | — |

On Windows, the project's `.sh` scripts run with Git Bash. The repository enforces LF line endings (`.gitattributes`).

## Basic commands

```bash
# Install dependencies (also installs the Husky commit-msg hook)
npm ci

# View the project graph
npx nx graph

# Export the graph to JSON (not versioned)
npx nx graph --file=graph.json

# Lint, test and build only what is affected relative to qa
npx nx affected -t lint test build --base=origin/qa

# Run a target of a specific project
npx nx run <project>:<target>

# Local environment (the profiles and the ports are at the start of the file)
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps --profile web up -d --build --wait
```

### Kafka and the schema registry go together

In Docker Compose, Apicurio keeps the Avro schemas in Kafka, and Kafka has no volume. Restarting either of them loses
nothing: the schemas come back with the same ids. A **new Kafka container** starts without events and without schemas,
and a service that was already running would go on using the old ids. So when Kafka or Apicurio changes in the Compose
file, stop everything and start it again:

```bash
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps --profile web down   # without -v
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps --profile web up -d --build --wait
```

This is what to do once if your environment was running before Apicurio kept its schemas in Kafka (BM-62): its registry
starts empty, and the events that were in Kafka could not be read with it. `down` without `-v` keeps the volumes, so the
databases, the photos and the keys stay. Let the orders in progress finish first: events that no service has read yet
are lost with the old Kafka.

## Workflow

- Branches: `feat/*`, `infra/*`, `ci/*`, `docs/*`, `test/*` → PR to `qa` → PR to `main`. Never commit directly to `qa` or `main`.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org), validated by commitlint in the `commit-msg` hook:

  ```text
  feat(order): add kafka producer adapter
  ```

- Before opening a PR: `npx nx affected -t lint test build` passes and `docs/PROGRESS.md` is updated.
- Language: commits, PRs, branch names, code, comments and this README in English; documentation under `docs/` and ADRs in Spanish.
