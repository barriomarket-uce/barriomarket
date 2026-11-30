# BarrioMarket — LocalDelivery Engine

Multi-tenant last-mile delivery platform for local merchants in Ecuador. Final project for the Distributed Programming course (UCE).

The system is made up of 16 microservices organized by Bounded Context (DDD), with hexagonal architecture in every service, domain events on Kafka, CQRS with a Transactional Outbox in Core Order, and SRI electronic invoicing through an anti-corruption layer. QA and PROD are deployed ephemerally on AWS Academy Learner Lab; day-to-day development runs locally with Docker Compose.

- Technical design: [`docs/architecture-proposal.md`](docs/architecture-proposal.md) (BM-ARCH-PROP-001; what gets built is Chapter 13 and Annex C).
- Requirements: [`docs/requirements.md`](docs/requirements.md) (REQ-01 … REQ-25).
- Progress status: [`docs/PROGRESS.md`](docs/PROGRESS.md).
- Architecture decisions: [`docs/adr/`](docs/adr/README.md).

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
| Go | 1.23 | `go.work` |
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

# Local environment (once deploy/compose/ exists)
docker compose -f deploy/compose/docker-compose.yml up -d
```

## Workflow

- Branches: `feat/*`, `infra/*`, `ci/*`, `docs/*`, `test/*` → PR to `qa` → PR to `main`. Never commit directly to `qa` or `main`.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org), validated by commitlint in the `commit-msg` hook:

  ```text
  feat(order): add kafka producer adapter
  ```

- Before opening a PR: `npx nx affected -t lint test build` passes and `docs/PROGRESS.md` is updated.
- Language: commits, PRs, branch names, code, comments and this README in English; documentation under `docs/` and ADRs in Spanish.
