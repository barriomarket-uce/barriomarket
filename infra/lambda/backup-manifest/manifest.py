"""Backup manifest domain logic (no AWS or framework dependencies).

The manifest field names match the columns of the Glue table
bm_backups.backup_manifests (infra/terraform/envs/academy-persistent/lambda_athena.tf).
"""

from __future__ import annotations

BACKUPS_PREFIX = "backups/"
DEFAULT_MANIFEST_PREFIX = "catalog/backups/"
UNKNOWN_ENVIRONMENT = "unknown"

MANIFEST_FIELDS = ("key", "size_bytes", "created_at", "environment")


def build_manifest(key: str, size: int, created_at: str, environment: str | None) -> dict:
    """Returns the manifest of one backup object, with exactly the Glue table columns."""
    if not key:
        raise ValueError("key must not be empty")
    if size < 0:
        raise ValueError("size must not be negative")
    return {
        "key": key,
        "size_bytes": int(size),
        "created_at": created_at,
        "environment": (environment or "").strip().lower() or UNKNOWN_ENVIRONMENT,
    }


def manifest_key(key: str, manifest_prefix: str = DEFAULT_MANIFEST_PREFIX) -> str:
    """Maps backups/<path> to a flat <manifest_prefix><path with '/' as '__'>.json.

    The manifest prefix holds a single level of files so the Athena table
    reads every manifest without partitions or recursive listing.
    """
    relative = key[len(BACKUPS_PREFIX):] if key.startswith(BACKUPS_PREFIX) else key
    if not relative:
        raise ValueError(f"key '{key}' has no object name after the backups prefix")
    prefix = manifest_prefix if manifest_prefix.endswith("/") else f"{manifest_prefix}/"
    return f"{prefix}{relative.replace('/', '__')}.json"
