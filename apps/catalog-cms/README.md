# catalog-cms

Strapi 5 Community, the editor of the stores and their products (REQ-06). It is a part of `catalog-service`, not
another service: [`apps/catalog-service`](../catalog-service/README.md) has the public API. The decisions are in
[ADR-018](../../docs/adr/ADR-018-strapi-catalogo.md).

## Start it

```powershell
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps up -d --build --wait postgres catalog-cms
```

- Panel: <http://localhost:1338/admin>
- Development user: `admin@barriomarket.example`, password `Barrio-local-1`
- If port 1338 is taken, set `CATALOG_CMS_PORT` before the command.

The first start loads three stores, with their categories, products and photos. After that, the content belongs to
the editors: no start changes it again. To load it again, delete the database and the photos (this also deletes the
data of the other services):

```powershell
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps down -v
```

`TEST_STORES_FILE` is the path of a JSON with more stores for that first load. Only
`deploy/compose/docker-compose.e2e.yml` sets it: the stores of the tests never reach AWS or the normal Compose.

## In AWS

There is no public route. `scripts/academy/up.sh` creates the administrator with a random password, in a Secret:

```bash
kubectl -n bm-apps port-forward svc/catalog-cms 1337:1337
kubectl -n bm-apps get secret catalog-cms -o jsonpath='{.data.ADMIN_EMAIL}' | base64 -d
kubectl -n bm-apps get secret catalog-cms -o jsonpath='{.data.ADMIN_PASSWORD}' | base64 -d
```

The edits made there are lost with `down.sh`.

## Link with catalog-service

Both have the same two secrets: `CATALOG_READ_TOKEN` and `CATALOG_NOTICE_KEY`. In AWS they are in the Secret
`catalog-link`, which `up.sh` creates once.

- **Read token** (`src/read-token.ts`): on every start, Strapi has one API token named `catalog-service` with that
  value. It only reads stores, categories and products. Strapi can only create random tokens, so this uses its
  internal token service. An integration test fails if an update of Strapi changes it.
- **Change notice** (`src/change-notice.ts`): after a change is saved, Strapi sends a signed notice to
  `CATALOG_SERVICE_URL`. The editor does not wait for it. The format is in
  [`libs/contracts/http`](../../libs/contracts/http/catalog-change-notice.md).
- Replacing only the file of a photo, in the media library, sends no notice: it shows in 60 seconds at most.

## Editing

- Write the decimals with a comma: `1,25`. The panel is in Spanish, and it reads `1.25` as 125.
- **Guardar** keeps a draft. **Publicar** is what the customers will see, and it needs every required field.
- The store of a product is the store of its category.
- A day of the schedule without slots is closed. 24 hours are `00:00` to `24:00`. A night past midnight is one slot
  on each day: `22:00` to `24:00`, and `00:00` to `02:00`.

## Develop

This project is not an npm workspace: it has its own `package-lock.json`, because Strapi needs React 18 and the web
has 19. The Nx targets install its dependencies when they are missing or when the lock changes.

```powershell
npx nx run catalog-cms:test              # rules and demonstration data
npx nx run catalog-cms:integration-test  # Strapi with a real PostgreSQL. Needs Docker
npx nx run catalog-cms:docker-build
```

To run Strapi outside Docker, copy `.env.example` to `.env` and run `npm exec strapi develop` in this folder, with
the PostgreSQL of Compose running.

| Folder | Content |
|---|---|
| `src/api`, `src/components` | The model: stores, categories, products, location and schedule |
| `src/validation` | Our rules. `middleware.ts` applies them to every write, also to the ones of the panel |
| `src/seed` | The demonstration stores and their first load |
| `config`, `src/admin` | Strapi settings |
| `scripts/render-photos.mjs` | Draws the photos of `src/seed/photos` |
