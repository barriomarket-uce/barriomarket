# shared-web-identity

Identity and correlation pieces of the REST adapters of the Java services (ADR-014):

- `IdentityHeaders`: names and parsing of `X-Tenant-Id`, `X-User-Id` and `X-User-Groups`, the
  headers that Kong sets from the claims of a validated Cognito access token. Each service decides
  which ones it requires. `merchantTenant` has the rule of the orders (BM-57): the tenant is required for
  `TENANT_OWNER` and `TENANT_STAFF`, and ignored for a `CUSTOMER`, who belongs to none.
- `Group`, `@AllowedGroups` and `GroupAuthorizationInterceptor`: RBAC by Cognito group, before the
  body is read, failing closed (an endpoint without `@AllowedGroups` is denied, 403).
- `CorrelationIdFilter`: `X-Correlation-Id` to the MDC and back in the response.
- `InvalidIdentityHeaderException` (400) and `GroupNotAllowedException` (403), mapped to RFC 9457
  problem details by each service.

## Why a library

This is the authorization boundary of every Java service. Two copies that drift apart (a group
parsed differently, an endpoint left without a rule) would be a security defect, not a style issue.

## Usage

Add `ec.barriomarket.shared.web` to `scanBasePackages` of the application (the filter and the
interceptor are components), register the interceptor for `/api/**` in a `WebMvcConfigurer` and
annotate every endpoint with `@AllowedGroups`. Tenant isolation stays in each service.

## Build

Nx project `shared-web-identity`; `build` runs `mvnw install -DskipTests`, after `java-parent` installs the parent POM.
