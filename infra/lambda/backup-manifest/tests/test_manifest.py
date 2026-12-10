import pytest

from manifest import MANIFEST_FIELDS, build_manifest, manifest_key

GLUE_COLUMNS = {"key", "size_bytes", "created_at", "environment"}


def test_manifest_keys_are_exactly_the_glue_columns():
    manifest = build_manifest("backups/20261209T080000/barriomarket.dump", 1024, "2026-12-09T08:00:00.000Z", "qa")

    assert set(manifest) == GLUE_COLUMNS
    assert tuple(manifest) == MANIFEST_FIELDS


def test_build_manifest_values():
    manifest = build_manifest("backups/a/b.dump", 42, "2026-12-09T08:00:00.000Z", " PROD ")

    assert manifest == {
        "key": "backups/a/b.dump",
        "size_bytes": 42,
        "created_at": "2026-12-09T08:00:00.000Z",
        "environment": "prod",
    }


@pytest.mark.parametrize("environment", [None, "", "   "])
def test_missing_environment_is_unknown(environment):
    assert build_manifest("backups/x", 1, "t", environment)["environment"] == "unknown"


def test_build_manifest_rejects_invalid_input():
    with pytest.raises(ValueError):
        build_manifest("", 1, "t", "qa")
    with pytest.raises(ValueError):
        build_manifest("backups/x", -1, "t", "qa")


def test_manifest_key_is_flat_under_prefix():
    assert (
        manifest_key("backups/20261209T080000/barriomarket.dump")
        == "catalog/backups/20261209T080000__barriomarket.dump.json"
    )
    assert manifest_key("backups/x.txt", "custom/prefix") == "custom/prefix/x.txt.json"


def test_manifest_key_rejects_bare_prefix():
    with pytest.raises(ValueError):
        manifest_key("backups/")
