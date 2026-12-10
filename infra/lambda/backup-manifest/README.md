# backup-manifest

AWS Lambda (Python 3.12) deployed by the persistent AWS Academy stack
(`infra/terraform/envs/academy-persistent/lambda_athena.tf`). It runs with `LabRole`.

For every object created under `backups/` in the artifacts bucket it writes a one-line
JSON manifest to `catalog/backups/<path with / as __>.json`:

```json
{"key":"backups/20261209T080000/barriomarket.dump","size_bytes":2048,"created_at":"2026-12-09T08:00:00.000Z","environment":"qa"}
```

The fields match the columns of the Glue table `bm_backups.backup_manifests`, queried
through the Athena workgroup `bm-academy`. The environment comes from the object user
metadata `environment` (`aws s3 cp ... --metadata environment=qa`); without it the
function uses `DEFAULT_ENVIRONMENT`.

## Tests

```bash
pip install -r requirements-dev.txt
pytest
```
