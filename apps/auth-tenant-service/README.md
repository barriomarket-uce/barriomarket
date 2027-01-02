# auth-tenant-service

Auth and Tenant bounded context (section 3.2.1 of the architecture proposal, ADR-014): the life cycle
of a tenant (merchant) and the assignment of Cognito users to a tenant. Java 21, Spring Boot 3.5,
hexagonal architecture, PostgreSQL schema `auth_tenant` (role `svc_auth`) and a transactional outbox
to the Kafka topic `tenant-events`.

Authentication itself is Amazon Cognito's (user pool of the persistent Terraform stack) and Kong's
(JWT validation and identity headers). This service owns what Cognito does not know: which tenants
exist, their RUC, plan and status, and which users belong to each tenant with which group.

## Architecture (hexagonal)

```
ec.barriomarket.tenant
├── domain        Tenant (aggregate), Ruc, TenantId, PlanTier, TenantStatus, Email, UserGroup,
│                 UserAccount, Actor; TenantAccessPolicy and RoleAssignmentPolicy; events and
│                 exceptions. No framework imports (ArchUnit).
├── ports
│   ├── in        RegisterTenant, GetTenant, SuspendTenant, ReactivateTenant, ChangeTenantPlan,
│   │             AssignUser, ListTenantUsers
│   └── out       TenantRepository, UserAccountRepository, DomainEventPublisher,
│                 IdentityDirectory, TenantActivityLog
├── application   One service per use case, without Spring
└── adapters
    ├── in/rest            TenantController, ActorResolver, ProblemDetailsAdvice, OpenAPI
    ├── out/persistence    JDBC repositories (JdbcClient; no JPA: two small tables)
    ├── out/messaging      Avro mapper and outbox publisher (libs/java/outbox)
    ├── out/identity       CognitoIdentityDirectory (AWS SDK v2), InMemoryIdentityDirectory (local)
    ├── out/logging        command log and GLOBAL_ADMIN audit
    └── config             wiring and Transactional*UseCase decorators (READ COMMITTED, 2 s)
```

Shared code comes from `libs/java/web-identity` (identity headers, `@AllowedGroups`, correlation id)
and `libs/java/outbox` (outbox store and relay with its own advisory lock, `BMTENANT`).

### Tenant

```
register -> ACTIVE --suspend--> SUSPENDED --reactivate--> ACTIVE
```

- Suspending a SUSPENDED tenant (or reactivating an ACTIVE one) is a 409.
- `changePlan` works in any status; asking for the current plan changes nothing and publishes no
  event (idempotent `PUT`).
- Every change increments `version` (optimistic locking) and records one event with the new version.

### RUC

13 digits. Digits 1-2 are the province (01-24, or 30 for Ecuadorians abroad); the third digit gives
the taxpayer type and the check rule:

| Third digit | Type | Check digit | Suffix |
|---|---|---|---|
| 0-5 | Natural person | Modulo 10 over the first 9 digits, coefficients 2,1,2,1,2,1,2,1,2 (a product above 9 loses 9); check = (10 - sum mod 10) mod 10, compared with digit 10 | digits 11-13 = `001` |
| 9 | Private company | Modulo 11 over the first 9 digits, coefficients 4,3,2,7,6,5,4,3,2; check = 11 - sum mod 11 (11 means 0, 10 is invalid), compared with digit 10 | digits 11-13 ≠ `000` |
| 6 | Public entity | Modulo 11 over the first 8 digits, coefficients 3,2,7,6,5,4,3,2; same rule, compared with digit 9 | digits 10-13 ≠ `0000` |

Third digits 7 and 8 are rejected. A RUC is registered once (unique constraint, 409).

### Users and groups

| Caller | May assign |
|---|---|
| `GLOBAL_ADMIN` | `TENANT_OWNER`, `TENANT_STAFF`, `COURIER` to any ACTIVE tenant |
| `TENANT_OWNER` | `TENANT_STAFF`, `COURIER` to its own ACTIVE tenant |
| anybody else | nothing |

`GLOBAL_ADMIN` is never assigned through the API (bootstrap and the TOTP script do it) and
`CUSTOMER` is not a tenant group: customers have no tenant. No user is assigned to a SUSPENDED
tenant. An e-mail belongs to one tenant only, because a Cognito user has a single `custom:tenant_id`.

Disabling or removing users is not implemented yet: no H2 use case needs it (recorded as pending in
`docs/PROGRESS.md`). Suspending a tenant stops its orders through `TenantSuspended`.

## Public client configuration

`GET /api/v1/config` gives the applications what they need to sign users in with Cognito (ADR-014):

```json
{ "cognito": { "region": "us-east-1", "userPoolId": "...", "clientId": "...", "endpoint": "https://cognito-idp.us-east-1.amazonaws.com/" } }
```

It is the only operation without an access token or identity headers, because it is read before the
sign-in. Every value is public: the client is `bm-api`, which has no secret, and the response holds
nothing of `bm-admin` or of the AWS account. `Cache-Control: public, max-age=60`. Kong serves it on a
route of its own (`bm-strip-identity`, `bm-rate-limit`, `bm-security-headers` and CORS for the development origins). Every
other operation still fails with 403 without its `@AllowedGroups` check.

The endpoint comes from the region. `COGNITO_PUBLIC_ENDPOINT` replaces it in local development only,
and the context refuses to start if it is set with the `academy` profile.

## REST API

Behind Kong at `/api/v1/tenants` (plugins `bm-jwt`, `bm-claims`, `bm-rate-limit`, `bm-security-headers` and CORS). The
identity comes from the headers Kong sets: `X-User-Id` (claim `sub`, required), `X-User-Groups`
(claim `cognito:groups`) and `X-Tenant-Id` (claim `tenant_id`). `GLOBAL_ADMIN` tokens have no
`tenant_id`, so `X-Tenant-Id` is optional here (the order services require it from a merchant).

| Method and path | Groups | Result |
|---|---|---|
| `POST /api/v1/tenants` | `GLOBAL_ADMIN` | 201 + `Location`; 409 duplicate RUC |
| `GET /api/v1/tenants/{id}` | `GLOBAL_ADMIN`; `TENANT_OWNER`, `TENANT_STAFF` of that tenant | 200; 404 for any other tenant |
| `POST /api/v1/tenants/{id}/suspension` | `GLOBAL_ADMIN` | 204; 409 if not ACTIVE |
| `POST /api/v1/tenants/{id}/reactivation` | `GLOBAL_ADMIN` | 204; 409 if not SUSPENDED |
| `PUT /api/v1/tenants/{id}/plan` | `GLOBAL_ADMIN` | 200 |
| `POST /api/v1/tenants/{id}/users` | `GLOBAL_ADMIN`; `TENANT_OWNER` of that tenant | 201 new, 200 same assignment again; 403 group not assignable; 409 suspended tenant or e-mail of another tenant or group |
| `GET /api/v1/tenants/{id}/users` | `GLOBAL_ADMIN`; `TENANT_OWNER` of that tenant | 200 with `directoryStatus` |

Any route gives a `503` with `Retry-After` when the database or Cognito do not answer in time. After a change, it says
that nobody knows if it was stored: read the tenant or its users before repeating it. Repeating a change that was stored is
safe: a `409` (register, suspend, reactivate) or the same result (plan, user).

| Route | Longest sum | Limit |
|---|---|---|
| Read a tenant | 2.5 s for a connection + 4 s without an answer | 6.5 s |
| Register, suspend, reactivate, plan | 2.5 s + 3 s of transaction + 4 s for a commit without an answer | 9.5 s |
| List users | Two reads and Cognito | 7.5 s, by `RequestDeadline` |
| Assign a user | A change and Cognito | 12.5 s, by `RequestDeadline` |

The web waits 10 s for a read and 15 s for a change, and Kong can use 1.8 s of them to connect.

A caller outside the groups gets 403 before any tenant rule; a tenant user asking for another tenant
gets 404, so the API never reveals that a tenant exists. Errors are RFC 9457 problem details. The
contract is versioned in [`openapi.yaml`](openapi.yaml) and checked by `OpenApiDriftIT`; regenerate
it with `./mvnw verify -pl :auth-tenant-service -DskipUnitTests -Dopenapi.regenerate=true`.

## Events

Topic `tenant-events` (3 partitions, key = tenant id, so the events of a tenant stay ordered). Avro
schemas in `libs/contracts/avro/tenant` (namespace `ec.barriomarket.tenant.events.v1`) registered in
Apicurio with `TopicRecordNameStrategy`:

| Event | When | order-command-service |
|---|---|---|
| `TenantRegistered` | register | status ACTIVE |
| `TenantSuspended` | suspend | status SUSPENDED: new orders are rejected (409) |
| `TenantReactivated` | reactivate | status ACTIVE |
| `TenantPlanChanged` | plan change | ignored |

Every event carries `tenantVersion`, so a consumer can ignore repeated or older events. Kafka
headers: `eventId`, `eventType`, `tenantId` and `correlationId`.

## Cognito

`CognitoIdentityDirectory` uses the AWS SDK v2 (`cognitoidentityprovider` with the URL connection
HTTP client) in `us-east-1` on the pool `USER_POOL_ID`. There are no credentials in the code or the
configuration: the default provider chain finds LabRole through the instance metadata service. In EKS
the pod carries the label `aws-access: "true"`, which `infra/k8s/academy/netpol-imds.yaml` allows to
reach IMDS.

- **Create**: `AdminCreateUser` with username = e-mail and the attributes `email`,
  `email_verified=true` and `custom:tenant_id`, then `AdminAddUserToGroup`. No `MessageAction`, so
  Cognito e-mails the invitation with a temporary password. The pool has no SES configuration: Cognito
  sends at most 50 e-mails a day and the temporary password expires after 1 day (a new
  `AdminCreateUser` with `RESEND` would be needed after that; not implemented).
- **Idempotent**: if the user already exists (`UsernameExistsException`), `ListUsers` with the
  filter `username = "<e-mail>"` reads its `custom:tenant_id`. Same tenant: the group is added
  (adding a member twice succeeds) and the call succeeds. Another tenant: 409.
- **List**: `ListUsers` cannot filter on custom attributes, so the users of a tenant are found by
  paging through the whole pool and filtering `custom:tenant_id` in the service. Acceptable for the
  size of the demonstration pool; a larger pool would need a group per tenant or a stored index.
- All the calls of an operation share 5 s; a failure is a 503.

### Consistency between the database and Cognito

`AssignUser` runs in one database transaction: it validates the rules, inserts the `user_accounts`
row and calls Cognito last.

- Cognito fails or times out: the transaction rolls back and there is no row, but the user may exist in Cognito, perhaps
  without its group.
- Cognito succeeds but the commit fails: the user exists in Cognito without its row.
- In both cases, repeating the **same** `POST` completes it, because the Cognito call is idempotent for the same tenant.
  **Known limit:** repeating it with another group leaves the user in both groups, with the permissions of both.
- `GET /users` joins the rows with the pool and shows `directoryStatus` per user
  (`FORCE_CHANGE_PASSWORD`, `CONFIRMED`... or `MISSING` when the pool has no such user of the tenant),
  which makes a partial assignment visible.

### Local profile

Docker Compose has no Cognito, so the `local` profile replaces it with `InMemoryIdentityDirectory`:
same rules (same tenant succeeds, another tenant is a conflict), users start in
`FORCE_CHANGE_PASSWORD`, no e-mail is sent and the users are lost on restart. It is created only with
the `local` profile, and the context refuses to start if `academy` is active too, so it can never run
in AWS. Outside `local` the service fails to start without `USER_POOL_ID` or `BM_API_CLIENT_ID`.

## Logging and audit

- Every change logs one INFO line after its transaction commits:
  `Tenant command applied: command=SuspendTenant tenantId=... status=ACTIVE->SUSPENDED version=1 actor=... correlationId=...`.
- Every operation of a `GLOBAL_ADMIN`, reads included, logs an INFO audit line on the logger
  `audit`: `Audit GLOBAL_ADMIN operation: actor=<X-User-Id> operation=GetTenant tenantId=...`. This
  is the audit of cross-tenant operations that ADR-014 left pending; a durable audit store is out of
  scope.
- The relay logs every published event with its topic, partition and offset. E-mails never reach the
  logs.
- MDC: `correlationId` (from `X-Correlation-Id` or generated) and `tenantId` (the tenant of the
  route). The `academy` profile writes ECS JSON.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME` | `localhost`, `5432`, `barriomarket` | |
| `DB_USER`, `DB_PASSWORD` | only in the `local` profile | Secret `db-auth-tenant-service` in EKS |
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:29092` | |
| `SCHEMA_REGISTRY_URL` | `http://localhost:8085/apis/ccompat/v7` | Apicurio |
| `USER_POOL_ID` | none | required outside `local`; `up.sh` passes the persistent stack output |
| `BM_API_CLIENT_ID` | made-up value in the `local` profile | app client `bm-api`, served by `/api/v1/config`; required outside `local`; `up.sh` passes the persistent stack output |
| `COGNITO_PUBLIC_ENDPOINT` | `/dev/cognito/` in the `local` profile | development only: Cognito endpoint given to the applications; refused with `academy` |
| `AWS_REGION` | `us-east-1` | |
| `DEMO_TENANT_ID` | none | required; Flyway placeholder of `V2__seed_demo_tenant.sql` |

`DEMO_TENANT_ID` is the id of the demonstration tenant. In AWS, `scripts/academy/up.sh` passes the
`demo_tenant_id` output of the persistent Terraform stack, which is also the `custom:tenant_id` of the
Cognito seed users. Docker Compose sets its own development value (see `deploy/compose/docker-compose.yml`),
unrelated to the Terraform one because there is no Cognito locally.

## Run locally

Prerequisites: JDK 21, Docker Desktop, Node 22 (`npm ci` at the repository root).

PowerShell, from the repository root:

```powershell
# Infrastructure and services (auth-tenant-service on host port 8083)
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps up -d --build

# Without Kong the identity headers go directly
$admin = @{ 'X-User-Id' = 'admin-1'; 'X-User-Groups' = 'GLOBAL_ADMIN' }
$body = '{"tradeName":"Panaderia La Esquina","ruc":"1790011674001","plan":"BASIC"}'
$tenant = Invoke-RestMethod -Method Post -Uri http://localhost:8083/api/v1/tenants -Headers $admin -ContentType 'application/json' -Body $body

# The owner of the tenant adds a courier (in-memory directory, no e-mail)
$owner = @{ 'X-Tenant-Id' = $tenant.id; 'X-User-Id' = 'owner-1'; 'X-User-Groups' = 'TENANT_OWNER' }
Invoke-RestMethod -Method Post -Uri "http://localhost:8083/api/v1/tenants/$($tenant.id)/users" -Headers $owner -ContentType 'application/json' -Body '{"email":"courier@laesquina.ec","group":"COURIER"}'
Invoke-RestMethod -Uri "http://localhost:8083/api/v1/tenants/$($tenant.id)/users" -Headers $owner

# Suspend it: order-command-service then rejects its orders with 409
Invoke-RestMethod -Method Post -Uri "http://localhost:8083/api/v1/tenants/$($tenant.id)/suspension" -Headers $admin
```

From source instead of Docker (port 8080): `.\mvnw.cmd -pl :auth-tenant-service spring-boot:run
"-Dspring-boot.run.profiles=local"` with `$env:DEMO_TENANT_ID` set to any UUID.

## Build and test with Nx

```powershell
npx nx run auth-tenant-service:test               # unit tests, ArchUnit, domain coverage >= 80 %
npx nx run auth-tenant-service:integration-test   # Testcontainers: PostGIS, Kafka, Apicurio; WireMock
npx nx run auth-tenant-service:build              # jar
npx nx run auth-tenant-service:docker-build       # image
```

Integration tests (Docker required):

- `FlywayMigrationIT`: the model belongs to `svc_auth` and the demo tenant is seeded from the
  placeholder. The other two stores of the catalogue (`V3__seed_demo_stores.sql`) have the ids and names of
  `apps/catalog-cms/src/seed/stores.json`.
- `RepositoryIT`: round trip, optimistic locking, unique RUC and unique e-mail.
- `TenantFlowIT`: HTTP API with Kong's headers, events on `tenant-events` read through the registry.
- `AtomicityIT`: a failing outbox write or Cognito call leaves no row.
- `CognitoIdentityDirectoryIT`: the adapter against WireMock speaking the AWS JSON protocol
  (`X-Amz-Target`) for `AdminCreateUser`, `AdminAddUserToGroup` and `ListUsers`.
- `OpenApiDriftIT`: `openapi.yaml` matches the generated document.

## Deployment (AWS Academy)

Helm chart `infra/helm/charts/bm-service` with `infra/helm/values/academy/auth-tenant-service.yaml`:
384 MiB request / 512 MiB limit, HPA 1-3, label `aws-access: "true"`, Ingress `/api/v1/tenants` with
the Kong plugins and the public Ingress `/api/v1/config`. `scripts/academy/up.sh` sets
`USER_POOL_ID`, `BM_API_CLIENT_ID` and `DEMO_TENANT_ID` from the outputs of the persistent stack. That LabRole may call `cognito-idp:AdminCreateUser`, `AdminAddUserToGroup`
and `ListUsers` is to be verified in the first QA cycle with the service.
