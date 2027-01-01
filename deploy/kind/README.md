# Local cluster (kind)

A temporary Kubernetes cluster to try the scripts of `scripts/academy` that act on a cluster (the ones with
`--target kind`) before they run on AWS Academy. It is not part of the CI, and it is not an environment
of the project: those are QA and PROD, on AWS Academy.

## Requirements

- Docker with about 8 GiB free, and `kubectl`, `helm`, `node`, `k6` and `go`.
- [kind](https://github.com/kubernetes-sigs/kind/releases) 0.33.0, in the `PATH` or in `~/.bm-academy/bin/kind`.
- The images of the services: `npx nx run-many -t docker-build -p order-query-service order-command-service inventory-service payment-service fleet-dispatch-engine tracking-service catalog-service catalog-cms web`

## Use

```bash
bash deploy/kind/up.sh --profile integration        # one replica, as QA; --profile full: two, as PROD
bash scripts/academy/pod-recovery.sh --target kind --profile integration
bash scripts/academy/hpa-load.sh --target kind --profile integration
bash scripts/academy/tracking-latency.sh --target kind
bash scripts/academy/assignment-burst.sh --target kind
bash scripts/academy/prod-load.sh --target kind --duration 1m
bash scripts/academy/gateway-balancer.sh --target kind   # Kong as in PROD; up.sh --profile integration undoes it
bash deploy/kind/down.sh
```

`up.sh` can run again to change the profile or to load new images.

The brokers and the stores run in the project `barriomarket-kind` of Docker Compose, with its own volumes: the orders of
the load tests never reach the everyday database (`barriomarket`). The ports are the same, so `up.sh` stops at once,
without touching anything, while another project uses one. `down.sh` deletes the containers **and the volumes** of that
project. `KIND_COMPOSE_PROJECT` gives it another name, which must start with `barriomarket-kind`: with any other, both
scripts refuse.

`--chart-args "--set shutdown.preStopSeconds=0"` adds Helm arguments to every service.

The cluster is `bm-local`, and its kubeconfig is `~/.bm-academy/kind/kubeconfig`. The scripts of this folder use only
that file: they neither read nor change yours. To look at the cluster, set `KUBECONFIG` in that terminal.

## What it has

| In the cluster | In Docker Compose |
|---|---|
| Eight services with the chart `bm-service`, and Strapi with its own, with the values of AWS Academy | PostgreSQL, Kafka, Apicurio, Redis and DynamoDB Local |
| Kong with its Ingress Controller, and its plugins | The token issuer that plays Cognito |
| metrics-server and Mosquitto | |

Three workers in two zones. With `--profile full`, an HAProxy on `http://localhost:18081` takes the place of the NLB: TCP,
with the same health check (HTTP every 10 s, two answers to change the state).

Strapi of the cluster uses the database of Compose, but it has its own volume for the photos. It loads both on its first
start, so with a new cluster over an old database the stores are there and their photos answer 404. `down.sh` and
`up.sh` start from an empty one.

## What it does not test

- **The NLB:** its DNS, its balancing between zones and what it does with open connections. HAProxy only shows that
  the step runs and how Kong closes.
- The Cluster Autoscaler, RDS and Cognito.
- The CPU of a t3.medium and the memory of its nodes: the nodes of kind see the whole computer. A rate that scales here
  may not be the one that scales there.
