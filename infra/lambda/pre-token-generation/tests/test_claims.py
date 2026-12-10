import pytest

from claims import AdminClientRequired, InvalidTriggerEvent, build_response

API_CLIENT = "api-client-id"
ADMIN_CLIENT = "admin-client-id"
TENANT = "4c89b905-7152-43d5-b67d-faed95558432"


def event(groups=None, tenant=TENANT, client=API_CLIENT, trigger="TokenGeneration_Authentication", version="2"):
    attributes = {"sub": "user-sub", "email": "demo@example.com"}
    if tenant is not None:
        attributes["custom:tenant_id"] = tenant
    return {
        "version": version,
        "triggerSource": trigger,
        "userPoolId": "us-east-1_test",
        "callerContext": {"clientId": client},
        "request": {
            "userAttributes": attributes,
            "groupConfiguration": {"groupsToOverride": groups or []},
            "scopes": ["aws.cognito.signin.user.admin"],
        },
        "response": {"claimsAndScopeOverrideDetails": None},
    }


def access_claims(result):
    return result["response"]["claimsAndScopeOverrideDetails"]["accessTokenGeneration"]["claimsToAddOrOverride"]


def test_copies_tenant_attribute_to_the_access_token():
    result = build_response(event(groups=["CUSTOMER"]), ADMIN_CLIENT)

    assert access_claims(result) == {"tenant_id": TENANT}
    assert "idTokenGeneration" not in result["response"]["claimsAndScopeOverrideDetails"]


def test_keeps_the_rest_of_the_event():
    original = event(groups=["TENANT_OWNER"])

    result = build_response(original, ADMIN_CLIENT)

    assert result["request"] == original["request"]
    assert result["callerContext"] == original["callerContext"]


def test_user_without_tenant_gets_no_claim():
    result = build_response(event(groups=["CUSTOMER"], tenant=None), ADMIN_CLIENT)

    assert not result["response"].get("claimsAndScopeOverrideDetails")


def test_global_admin_through_bm_api_is_rejected():
    with pytest.raises(AdminClientRequired):
        build_response(event(groups=["GLOBAL_ADMIN"], tenant=None, client=API_CLIENT), ADMIN_CLIENT)


def test_global_admin_on_refresh_through_bm_api_is_rejected():
    refresh = event(groups=["GLOBAL_ADMIN"], tenant=None, trigger="TokenGeneration_RefreshTokens")

    with pytest.raises(AdminClientRequired):
        build_response(refresh, ADMIN_CLIENT)


def test_global_admin_without_caller_context_is_rejected():
    no_context = event(groups=["GLOBAL_ADMIN"], tenant=None)
    del no_context["callerContext"]

    with pytest.raises(AdminClientRequired):
        build_response(no_context, ADMIN_CLIENT)


def test_global_admin_through_bm_admin_is_allowed():
    result = build_response(event(groups=["GLOBAL_ADMIN"], tenant=None, client=ADMIN_CLIENT), ADMIN_CLIENT)

    assert not result["response"].get("claimsAndScopeOverrideDetails")


def test_other_groups_may_use_bm_admin():
    result = build_response(event(groups=["TENANT_OWNER"], client=ADMIN_CLIENT), ADMIN_CLIENT)

    assert access_claims(result) == {"tenant_id": TENANT}


def test_missing_admin_client_id_fails_closed():
    with pytest.raises(ValueError):
        build_response(event(groups=["CUSTOMER"]), "")


@pytest.mark.parametrize("version", ["1", None])
def test_rejects_v1_events(version):
    with pytest.raises(InvalidTriggerEvent):
        build_response(event(groups=["CUSTOMER"], version=version), ADMIN_CLIENT)


def test_rejects_event_without_request():
    malformed = event(groups=["CUSTOMER"])
    del malformed["request"]

    with pytest.raises(InvalidTriggerEvent):
        build_response(malformed, ADMIN_CLIENT)
