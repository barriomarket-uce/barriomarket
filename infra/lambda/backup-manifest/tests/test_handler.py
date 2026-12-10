import json

from handler import lambda_handler


class FakeS3:
    """In-memory stand-in for the boto3 S3 client calls used by the handler."""

    def __init__(self, metadata=None):
        self.metadata = metadata or {}
        self.puts = []

    def head_object(self, Bucket, Key):
        return {"Metadata": self.metadata.get(Key, {})}

    def put_object(self, Bucket, Key, Body, ContentType):
        self.puts.append({"Bucket": Bucket, "Key": Key, "Body": Body, "ContentType": ContentType})


def s3_event(key, size=10, bucket="bm-academy-artifacts-test"):
    return {
        "Records": [
            {
                "eventTime": "2026-12-09T08:00:00.000Z",
                "s3": {"bucket": {"name": bucket}, "object": {"key": key, "size": size}},
            }
        ]
    }


def test_writes_manifest_with_object_metadata_environment(monkeypatch):
    monkeypatch.delenv("MANIFEST_PREFIX", raising=False)
    key = "backups/20261209T080000/barriomarket.dump"
    s3 = FakeS3(metadata={key: {"environment": "qa"}})

    result = lambda_handler(s3_event(key, size=2048), s3=s3)

    assert result == {"manifests": ["catalog/backups/20261209T080000__barriomarket.dump.json"]}
    put = s3.puts[0]
    assert put["Bucket"] == "bm-academy-artifacts-test"
    assert put["ContentType"] == "application/json"
    assert json.loads(put["Body"]) == {
        "key": key,
        "size_bytes": 2048,
        "created_at": "2026-12-09T08:00:00.000Z",
        "environment": "qa",
    }
    # One JSON object per line, as the Athena JSON SerDe expects.
    assert put["Body"].decode("utf-8").count("\n") == 1


def test_decodes_url_encoded_keys_and_uses_default_environment(monkeypatch):
    monkeypatch.setenv("DEFAULT_ENVIRONMENT", "academy")
    s3 = FakeS3()

    lambda_handler(s3_event("backups/smoke+test/file%281%29.txt"), s3=s3)

    body = json.loads(s3.puts[0]["Body"])
    assert body["key"] == "backups/smoke test/file(1).txt"
    assert body["environment"] == "academy"


def test_ignores_objects_outside_backups_and_folder_markers():
    s3 = FakeS3()

    result = lambda_handler(
        {"Records": s3_event("catalog/backups/x.json")["Records"] + s3_event("backups/folder/")["Records"]},
        s3=s3,
    )

    assert result == {"manifests": []}
    assert s3.puts == []
