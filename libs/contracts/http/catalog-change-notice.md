# Catalog change notice

`catalog-cms` (Strapi) tells `catalog-service` that the catalog changed, so that its cache is no longer valid
(BM-56, ADR-018). It is internal: no route of Kong covers it.

```
POST /internal/catalog/changes
Content-Type: application/json
X-Catalog-Timestamp: 1767225600
X-Catalog-Signature: sha256=<hex>

{"changes":1}
```

| Part | Meaning |
|---|---|
| `X-Catalog-Timestamp` | Unix time in seconds, set again in every attempt |
| `X-Catalog-Signature` | HMAC-SHA256 of `<timestamp>.<body>`, with the key that both services share |
| `changes` | How many changes the notice groups. Only for the logs: any notice invalidates the whole catalog |

| Answer | Meaning |
|---|---|
| `204` | The cache is no longer valid |
| `400` | The body is not the one above |
| `401` | Wrong signature, or a timestamp more than 5 minutes away from the clock of the receiver, in any direction |
| `503` | The cache could not be invalidated: send it again |

A repeated notice is harmless: it only makes the service read the catalog again.

`catalog-change-notice.example.json` is a signed example. The tests of both services check it, so the two sides
cannot sign in a different way.
