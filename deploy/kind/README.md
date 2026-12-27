# Local cluster (kind)

A temporary Kubernetes cluster to try the scripts that act on a cluster (`scripts/academy/pod-recovery.sh` and
`scripts/academy/hpa-load.sh`) before they run on AWS Academy. It is not part of the CI, and it is not an environment
of the project: those are QA and PROD, on AWS Academy.

## Requirements

- Docker with about 8 GiB free, and `kubectl`, `helm`, `node`, `k6` and `go`.
- [kind](https://github.com/kubernetes-sigs/kind/releases) 0.33.0, in the `PATH` or in `~/.bm-academy/bin/kind`.
- The images of the services: `npx nx run-many -t docker-build -p order-query-service order-command-service fleet-dispatch-engine tracking-service web`

## Use

```bash
bash deploy/kind/up.sh --profile integration        # one replica, as QA; --profile full: two, as PROD
bash scripts/academy/pod-recovery.sh --target kind --profile integration
bash scripts/academy/hpa-load.sh --target kind --profile integration
bash deploy/kind/down.sh
```

`up.sh` can run again to change the profile or to load new images. It stops the services of Docker Compose, which share
the consumer groups of Kafka with the ones of the cluster, and keeps its brokers and stores.
`--chart-args "--set shutdown.preStopSeconds=0"` adds Helm arguments to every service.

The cluster is `bm-local`, and its kubeconfig is `~/.bm-academy/kind/kubeconfig`. The scripts of this folder use only
that file: they neither read nor change yours. To look at the cluster, set `KUBECONFIG` in that terminal.

## What it has

| In the cluster | In Docker Compose |
|---|---|
| The five services, with the chart `bm-service` and the values of AWS Academy | PostgreSQL, Kafka, Apicurio, Redis and DynamoDB Local |
| Kong with its Ingress Controller, and its plugins | The token issuer that plays Cognito |
| metrics-server and Mosquitto | |

Three workers in two zones. With `--profile full`, an HAProxy on `http://localhost:18081` takes the place of the NLB: TCP,
with the same health check (HTTP every 10 s, two answers to change the state).

## What it does not test

- **The NLB:** its DNS, its balancing between zones and what it does with open connections. HAProxy only shows that
  the step runs and how Kong closes.
- The Cluster Autoscaler, RDS and Cognito.
- The CPU of a t3.medium and the memory of its nodes: the nodes of kind see the whole computer. A rate that scales here
  may not be the one that scales there. A write takes less CPU on a desktop, so `hpa-load.sh` needs a lower request to
  scale here: `--chart-args "--set resources.requests.cpu=75m"`. Never change it in the values of AWS Academy.
