"""S3 adapter: writes a JSON manifest for every object created under backups/.

Triggered by the s3:ObjectCreated:* notification of the artifacts bucket
(filter prefix backups/). Runs with LabRole as its execution role.
"""

from __future__ import annotations

import json
import logging
import os
from typing import Any
from urllib.parse import unquote_plus

from manifest import BACKUPS_PREFIX, DEFAULT_MANIFEST_PREFIX, build_manifest, manifest_key

logger = logging.getLogger()
logger.setLevel(logging.INFO)

_s3_client: Any = None


def _default_client() -> Any:
    """Creates the boto3 S3 client lazily so unit tests never import boto3."""
    global _s3_client
    if _s3_client is None:
        import boto3

        _s3_client = boto3.client("s3")
    return _s3_client


def _object_environment(s3: Any, bucket: str, key: str, fallback: str) -> str:
    """Reads the 'environment' user metadata (x-amz-meta-environment) of the object."""
    head = s3.head_object(Bucket=bucket, Key=key)
    return head.get("Metadata", {}).get("environment") or fallback


def lambda_handler(event: dict, context: Any = None, s3: Any = None) -> dict:
    s3 = s3 or _default_client()
    manifest_prefix = os.environ.get("MANIFEST_PREFIX", DEFAULT_MANIFEST_PREFIX)
    default_environment = os.environ.get("DEFAULT_ENVIRONMENT", "unknown")

    written: list[str] = []
    for record in event.get("Records", []):
        bucket = record["s3"]["bucket"]["name"]
        key = unquote_plus(record["s3"]["object"]["key"])
        if not key.startswith(BACKUPS_PREFIX) or key.endswith("/"):
            logger.info("Skipping object outside backups/ or folder marker: %s", key)
            continue

        manifest = build_manifest(
            key=key,
            size=int(record["s3"]["object"].get("size", 0)),
            created_at=record["eventTime"],
            environment=_object_environment(s3, bucket, key, default_environment),
        )
        target = manifest_key(key, manifest_prefix)
        s3.put_object(
            Bucket=bucket,
            Key=target,
            Body=(json.dumps(manifest, separators=(",", ":")) + "\n").encode("utf-8"),
            ContentType="application/json",
        )
        logger.info("Wrote manifest s3://%s/%s", bucket, target)
        written.append(target)

    return {"manifests": written}
