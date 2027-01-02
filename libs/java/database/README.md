# shared-database

`DatabaseFailures.isTransient` says which errors of the database may be gone in the next attempt: no free connection, a
connection that was cut, a lock that took too long, a deadlock, or a transaction out of time. A broken constraint is not
one of them.

## Why a library

The services use the rule to decide between a `503`, which the caller may try again, and a `500`, which is an error of the
service. A copy that drifts would answer `500` to a database that only needs a moment, and no test of the other services
would notice. The five Java services use it: `order-command-service`, `order-query-service`, `inventory-service`,
`payment-service` and `auth-tenant-service`.

What each service answers stays in the service: its exceptions, its codes and its texts are part of its API.
