import logging

import pytest

from claims import AdminClientRequired
from handler import lambda_handler

ADMIN_CLIENT = "admin-client-id"


def event(groups, client="api-client-id", tenant="4c89b905-7152-43d5-b67d-faed95558432"):
    attributes = {"sub": "user-sub", "email": "secret-person@example.com"}
    if tenant:
        attributes["custom:tenant_id"] = tenant
    return {
        "version": "2",
        "triggerSource": "TokenGeneration_Authentication",
        "callerContext": {"clientId": client},
        "request": {"userAttributes": attributes, "groupConfiguration": {"groupsToOverride": groups}},
        "response": {},
    }


def test_reads_admin_client_from_environment(monkeypatch):
    monkeypatch.setenv("ADMIN_CLIENT_ID", ADMIN_CLIENT)

    result = lambda_handler(event(["GLOBAL_ADMIN"], client=ADMIN_CLIENT, tenant=None))

    assert result["callerContext"]["clientId"] == ADMIN_CLIENT


def test_propagates_the_denial_so_cognito_fails_the_sign_in(monkeypatch):
    monkeypatch.setenv("ADMIN_CLIENT_ID", ADMIN_CLIENT)

    with pytest.raises(AdminClientRequired):
        lambda_handler(event(["GLOBAL_ADMIN"], tenant=None))


def test_missing_environment_variable_fails_closed(monkeypatch):
    monkeypatch.delenv("ADMIN_CLIENT_ID", raising=False)

    with pytest.raises(ValueError):
        lambda_handler(event(["CUSTOMER"]))


def test_logs_carry_no_personal_data(monkeypatch, caplog):
    monkeypatch.setenv("ADMIN_CLIENT_ID", ADMIN_CLIENT)
    caplog.set_level(logging.INFO)

    lambda_handler(event(["CUSTOMER"]))

    assert "secret-person@example.com" not in caplog.text
    assert "user-sub" not in caplog.text
    assert "claims=['tenant_id']" in caplog.text
