# web

Web app of customers and merchants (REQ-03, ADR-015): Next.js 16 static export served by nginx, on the
same address as the API, behind Kong. This is the base (BM-41): sign-in with Cognito, session, zones by
role and the shared screens SHR-01, SHR-02, SHR-07 and SHR-08. The screens of each zone come with BM-42,
BM-43 and BM-48.

## Routes

| Route | Who | Screen |
|---|---|---|
| `/` | everyone | SHR-01, then the home of the role or `/login` |
| `/login` | no session | SHR-02. `?volver=` holds the route that asked for the session |
| `/cliente` | `CUSTOMER` | the session, until BM-42 |
| `/comercio` | `TENANT_OWNER`, `TENANT_STAFF` | the session, until BM-43 |
| `/acceso-denegado` | any session | SHR-08. The only screen of `COURIER` and `GLOBAL_ADMIN` |

The role comes from `cognito:groups` of the access token. It only decides what to show: every service
checks the role again. After the sign-in, the user returns to the route that asked for it only if it is a
route of a zone that the role may enter (`destinationAfterSignIn` in `src/session/access.ts`).

## Structure

```
src/config    GET /api/v1/config and the address of the server
src/session   Cognito client, session, roles and zones
src/api       the only HTTP client of the API
src/ui        screens and components; texts in Spanish
src/app       routes
scripts       design tokens, CSP hashes and check of the build
nginx         configuration of the image
e2e           Playwright
```

- **A new screen of a zone** goes under `src/app/(app)/cliente` or `src/app/(app)/comercio`, whose layout
  already checks the role. It calls the API with `useApi().request('/api/v1/...')`, never with `fetch`.
- **Styles:** CSS modules with the variables of `src/styles/tokens.css`, generated from
  `docs/ux/propuesta/tokens.json` with `node apps/web/scripts/generate-tokens.mjs`. A test fails when
  they differ. No `style` attributes: the CSP blocks them, and the image build fails if a page has one.
- `crypto.subtle` and `crypto.randomUUID` do not exist here: the environments of AWS Academy are plain
  HTTP, which is not a secure context.

## Session

- The access token lives only in memory; the refresh token, in `sessionStorage`, so the session ends with
  the tab. The password goes to Cognito and is neither stored nor logged.
- The token is renewed one minute before it expires. Simultaneous requests share one renewal.
- 401: renews once and repeats the request; a second 401 ends the session. 403 does not end it.
- Without network the session is kept. Signing out revokes the refresh token; an access token already
  issued stays valid for Kong until it expires (up to 1 h).

## Run locally

PowerShell, from the repository root, with Docker Desktop and Node 22 (`npm ci`):

```powershell
$compose = 'compose', '-f', 'deploy/compose/docker-compose.yml', '--profile', 'infra', '--profile', 'apps', '--profile', 'web'
docker @compose up -d --build --wait
Start-Process http://localhost:8088
docker @compose down -v
```

Kong serves the web app, the API and a development token issuer at `/dev/cognito/`
(`deploy/compose/token-issuer`), which never leaves Docker Compose. Users, all with the password
`barrio-local-1`: `demo-customer`, `demo-owner`, `demo-staff`, `demo-courier` and `bm-global-admin`
(answers the MFA challenge, so it cannot sign in). From a phone of the same network, open
`http://<address of this computer>:8088`.

The issuer creates its key on start. If it restarts, run the `up` command again so that Kong gets the new
one.

To see changes at once, with the stack running:

```powershell
npx nx run web:serve   # http://localhost:3000
```

Open http://localhost:3000/servidor first and save `http://localhost:8088`. That screen exists only under
`next dev`; `scripts/check-build.mjs` fails if a build has it.

## Tests

```powershell
Remove-Item Env:NoDefaultCurrentDirectoryInExePath -ErrorAction SilentlyContinue
npx nx run-many -t lint typecheck test build -p web
npx playwright install chromium
npx nx run web:e2e      # needs the web profile running
```

Every Playwright test runs at 390x844 and at 1440x900, and fails if the CSP blocks something.

## Image and deployment

`npx nx run web:docker-build`. nginx 1.30 as user 101 on 8080, for amd64 and arm64.

- `/health/live` and `/health/ready`. Files under `/_next/static` are cached for one year; pages, never
  without asking.
- `/api/*` and `/ws/*` that no route of Kong takes get a 404 in JSON, never a page.
- CSP without `'unsafe-inline'`: `scripts/csp-hashes.mjs` writes the hashes of the inline scripts of each
  page. No HSTS and no `upgrade-insecure-requests`, which would break the HTTP environments.
- Helm: `infra/helm/bm-service` with `infra/helm/values/academy/web.yaml` (limit 64 MiB). Its route `/`
  has no methods, or Kong would prefer it over the API routes that list none.
