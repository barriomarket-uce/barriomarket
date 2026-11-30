# BarrioMarket — LocalDelivery Engine

Plataforma multi-tenant de delivery de última milla para comercios locales en Ecuador. Proyecto final de Programación Distribuida (UCE).

El sistema se compone de 16 microservicios organizados por Bounded Context (DDD), con arquitectura hexagonal en todos los servicios, eventos de dominio en Kafka, CQRS con Transactional Outbox en Core Order y facturación electrónica SRI a través de una capa anticorrupción. QA y PROD se despliegan de forma efímera en AWS Academy Learner Lab; el desarrollo diario es local con Docker Compose.

- Diseño técnico: [`docs/architecture-proposal.md`](docs/architecture-proposal.md) (BM-ARCH-PROP-001; lo que se construye es el Capítulo 13 y el Anexo C).
- Requerimientos: [`docs/requirements.md`](docs/requirements.md) (REQ-01 … REQ-25).
- Estado del avance: [`docs/PROGRESS.md`](docs/PROGRESS.md).

## Estructura del monorepo

Monorepo [Nx](https://nx.dev) políglota (Java, Go, TypeScript y Python).

```text
barriomarket/
├── nx.json                 # targetDefaults, namedInputs, plugins Nx
├── package.json            # Nx, plugins y herramientas JS
├── go.work                 # workspace Go multi-módulo
├── apps/                   # microservicios y clientes (uno por carpeta)
├── libs/
│   └── contracts/
│       ├── proto/          # contratos gRPC (.proto + buf)
│       ├── avro/           # esquemas de eventos Kafka
│       ├── graphql/        # esquemas GraphQL
│       └── mqtt/           # JSON Schemas de tópicos MQTT
├── infra/
│   ├── terraform/          # pilas persistente y efímera de AWS Academy
│   ├── helm/               # chart genérico bm-service y values
│   ├── k8s/                # manifiestos de plataforma in-cluster
│   ├── sql/                # esquemas y roles por servicio (bm-schemas.sql)
│   └── k6/                 # escenarios de carga
├── deploy/compose/         # entorno local con Docker Compose
├── scripts/academy/        # bootstrap.sh, up.sh, down.sh, cost-meter.sh
├── tools/                  # generadores Nx propios
└── docs/
    ├── adr/                # Architecture Decision Records
    └── evidence/           # índice de evidencias (EVIDENCE.md)
```

## Requisitos

| Herramienta | Versión | Archivo que la fija |
|---|---|---|
| Node.js | 22 | `.nvmrc` |
| Java (JDK) | 21 | `.java-version` |
| Go | 1.23 | `go.work` |
| Python | 3.12 | `.python-version` |
| Docker (con Compose v2) | reciente | — |
| Git | ≥ 2.40 | — |

En Windows, los scripts `.sh` del proyecto se ejecutan con Git Bash. El repositorio fuerza fin de línea LF (`.gitattributes`).

## Comandos básicos

```bash
# Instalar dependencias (también instala el hook commit-msg de Husky)
npm ci

# Ver el grafo de proyectos
npx nx graph

# Exportar el grafo a JSON (no se versiona)
npx nx graph --file=graph.json

# Lint, test y build solo de lo afectado respecto de qa
npx nx affected -t lint test build --base=origin/qa

# Ejecutar un target de un proyecto concreto
npx nx run <proyecto>:<target>

# Entorno local (cuando exista deploy/compose/)
docker compose -f deploy/compose/docker-compose.yml up -d
```

## Flujo de trabajo

- Ramas: `feat/*`, `infra/*`, `ci/*`, `docs/*`, `test/*` → PR a `qa` → PR a `main`. Nunca se hace commit directo a `qa` ni a `main`.
- Commits con [Conventional Commits](https://www.conventionalcommits.org), validados por commitlint en el hook `commit-msg`:

  ```text
  feat(order): add kafka producer adapter
  ```

- Antes de abrir un PR: `npx nx affected -t lint test build` en verde y `docs/PROGRESS.md` actualizado.
