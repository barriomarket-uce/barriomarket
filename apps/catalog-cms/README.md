# catalog-cms

Strapi 5 Community, the editor of the stores and their products (REQ-06). It is a part of `catalog-service`, not
another service: the public API of the catalog arrives with BM-56. The decisions are in
[ADR-018](../../docs/adr/ADR-018-strapi-catalogo.md).

## Start it

```powershell
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile catalog up -d --build --wait postgres catalog-cms
```

- Panel: <http://localhost:1337/admin>
- Development user: `admin@barriomarket.example`, password `Barrio-local-1`
- If port 1337 is taken, set `CATALOG_CMS_PORT` before the command.

The first start loads three stores, with their categories, products and photos. After that, the content belongs to
the editors: no start changes it again. To load it again, delete the database and the photos (this also deletes the
data of the other services):

```powershell
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile catalog down -v
```

## In AWS

There is no public route. `scripts/academy/up.sh` creates the administrator with a random password, in a Secret:

```bash
kubectl -n bm-apps port-forward svc/catalog-cms 1337:1337
kubectl -n bm-apps get secret catalog-cms -o jsonpath='{.data.ADMIN_EMAIL}' | base64 -d
kubectl -n bm-apps get secret catalog-cms -o jsonpath='{.data.ADMIN_PASSWORD}' | base64 -d
```

The edits made there are lost with `down.sh`.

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
