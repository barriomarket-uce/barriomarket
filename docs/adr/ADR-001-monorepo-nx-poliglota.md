# ADR-001 — Monorepo Nx políglota

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Actualizada:** 2026-11-30 — convenciones de tags, reglas de límites de módulo y caché remoto en Nx Cloud; 2026-12-26 (BM-45) — E2E y carga sin Nx Cloud, y proyecto `contracts-proto`
- **Requerimientos relacionados:** REQ-01, REQ-07

## Contexto

> **Alcance (2026-12-28):** son 13 servicios, no 16 ([ADR-016](ADR-016-recorte-13-servicios.md)). Los scopes `billing` y `merchant` quedan en `eslint.config.mjs` hasta BM-64. Hecho en BM-64 (2027-01-01).

BarrioMarket se compone de 16 microservicios escritos en cuatro runtimes (Java 21, Go 1.23, Node 22 + TypeScript y Python 3.12) más clientes web, móviles y de escritorio. Los servicios comparten contratos (`.proto`, Avro, GraphQL y JSON Schemas de MQTT) y deben compilarse, probarse y empaquetarse en un único pipeline de GitHub Actions. Los ciclos en AWS Academy son efímeros y con tope de gasto, por lo que cada imagen publicada en ECR debe corresponder a un commit verificado de forma hermética (propuesta §9.1–9.2).

## Decisión

Se usa un único repositorio administrado con **Nx** (`nx.json` en la raíz):

- `apps/` contiene un proyecto por microservicio o cliente; `libs/` contiene librerías compartidas por lenguaje y `libs/contracts/` (proto, avro, graphql, mqtt), de las que se **genera** código en lugar de duplicarlo.
- Plugins por lenguaje: `@nx/js`, `@nx/node`, `@nx/eslint`, `@nx-go/nx-go`, `@jnxplus/nx-maven` y `@nxlv/python`.
- Cada `project.json` declara tags (`scope:*`, `type:*`, `lang:*`) e `implicitDependencies` hacia `libs/contracts`, de modo que un cambio en un `.proto` afecta a productores y consumidores; `@nx/enforce-module-boundaries` restringe las dependencias entre dominios (ver *Convenciones de tags*).
- CI ejecuta `nx affected -t lint test build` contra la rama base del PR (`qa` o `main`); `namedInputs.production` excluye pruebas y documentación.
- Toolchains fijados en archivos versionados: `.nvmrc` (22), `.java-version` (21), `go.work` (1.23) y `.python-version` (3.12).
- **Caché remoto en Nx Cloud**, compartido entre CI y desarrolladores. `nx.json` solo guarda el `nxCloudId` (no es secreto). En GitHub Actions, el job `affected` usa un token de CI `read-write` (`NX_CLOUD_ACCESS_TOKEN`) solo en los push a `qa` y `main`, y un token `read-only` (`NX_CLOUD_ACCESS_TOKEN_READ_ONLY`) en los PRs, cuyas escrituras quedan en una caché aislada por rama. Ambos tokens se guardan como secretos del repositorio y nunca en archivos versionados. Las máquinas sin autenticar (p. ej. PRs desde forks) tienen acceso de solo lectura, y los desarrolladores se autentican con `npx nx login`.
- La misma estructura alimenta las imágenes que `academy-publish.yml` sube a ECR y los valores Helm de `infra/helm/values/academy/`.

- **E2E Tests y Load Tests no usan Nx Cloud** (`NX_NO_CLOUD: "true"`, sin token; BM-45). Sus targets no se guardan en caché, así que la conexión no ahorraba nada, y cada ejecución conectada gasta créditos del plan gratuito (al 90 % en diciembre de 2026). «Lint and Build», «Unit Tests» y «Functional Tests» siguen conectados.
- **`contracts-proto`** (`libs/contracts/proto`, tags `scope:shared` y `type:contracts`) es el proyecto de los contratos gRPC: su `lint` ejecuta `buf lint`. `fleet-dispatch-engine` y `order-command-service` lo declaran en `implicitDependencies` y lo incluyen en los inputs de su caché, de modo que un cambio en un `.proto` los vuelve a compilar y probar.

### Convenciones de tags

Cada proyecto declara exactamente un `scope:*`, exactamente un `type:*` y, cuando corresponda, un `lang:*`.

| Familia | Valores | Uso |
|---|---|---|
| `scope:<dominio>` | `edge`, `auth`, `order`, `payment`, `catalog`, `merchant`, `fleet`, `billing`, `notification`, `reporting`, `ai`, `automation` (Bounded Contexts del §9.1) y `shared` | Aislamiento entre dominios |
| `type:<tipo>` | `app`, `lib`, `contracts` | Rol del proyecto en el grafo |
| `lang:<lenguaje>` | `java`, `go`, `ts`, `py` | Informativo (filtrado con `nx show projects --projects tag:lang:go`); no lleva restricciones |

Reglas de `@nx/enforce-module-boundaries`, que se configuran en `eslint.config.mjs` (flat config, nivel `error`):

| Tag de origen | Solo puede depender de |
|---|---|
| `scope:<dominio>` | `scope:<dominio>` (el mismo), `scope:shared`, `type:contracts` |
| `scope:shared` | `scope:shared`, `type:contracts` |
| `type:contracts` | nada |

La regla analiza los imports de TypeScript y JavaScript. Para Java, Go y Python, el aislamiento equivalente lo verifican ArchUnit, go-arch-lint e import-linter (REQ-10).

## Alternativas consideradas

- **Un repositorio por microservicio (polyrepo):** descartada. Los contratos compartidos tendrían que publicarse como paquetes versionados en cuatro ecosistemas, y no habría un grafo único para calcular qué servicios afecta un cambio; cada ciclo efímero en AWS Academy exigiría coordinar versiones entre repositorios.
- **Monorepo sin orquestador (scripts propios por lenguaje):** descartada. Sin grafo de proyectos ni caché, cada PR compilaría los 16 servicios y el pipeline no cumpliría el objetivo de < 12 min de REQ-07.
- **Bucket S3 de la pila persistente de AWS Academy como caché remoto:** descartada. Las credenciales de AWS Academy duran ≈ 4 h, así que el CI perdería acceso a la caché.

## Consecuencias

**Positivas**

- Un solo PR puede cambiar un contrato y todos sus consumidores de forma atómica.
- `nx affected` limita lint, test y build a lo impactado; la caché evita recompilar artefactos sin cambios.
- Las reglas de límites de módulo hacen verificable el aislamiento entre Bounded Contexts (REQ-10).

**Negativas**

- El equipo depende de plugins comunitarios para Go, Maven y Python, que deben registrarse en `nx.json` cuando exista el primer servicio de cada lenguaje.
- El repositorio crece con cuatro toolchains; la máquina de desarrollo necesita todos instalados para compilar localmente lo afectado.
