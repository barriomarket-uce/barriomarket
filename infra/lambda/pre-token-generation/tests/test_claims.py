import pytest

from claims import AdminClientRequired, InvalidTriggerEvent, added_claims, build_response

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


def real_event(group_configuration, attributes=None, response=None):
    """Shape of the event Cognito sent for bm-global-admin before joining a group (BM-32)."""
    return {
        "version": "2",
        "triggerSource": "TokenGeneration_Authentication",
        "region": "us-east-1",
        "userPoolId": "us-east-1_test",
        "userName": "bm-global-admin",
        "callerContext": {"awsSdkVersion": "aws-sdk-unknown-unknown", "clientId": API_CLIENT},
        "request": {
            "userAttributes": attributes
            if attributes is not None
            else {"sub": "user-sub", "email_verified": "true", "email": "bm-global-admin@example.com"},
            "groupConfiguration": group_configuration,
            "scopes": ["aws.cognito.signin.user.admin"],
        },
        "response": response if response is not None else {"claimsAndScopeOverrideDetails": None},
    }


@pytest.mark.parametrize(
    "group_configuration",
    [
        None,
        {},
        {"groupsToOverride": None, "iamRolesToOverride": None, "preferredRole": None},
        {"groupsToOverride": [], "iamRolesToOverride": [], "preferredRole": None},
    ],
    ids=["null", "empty-object", "null-lists", "empty-lists"],
)
def test_user_without_groups_and_tenant_signs_in(group_configuration):
    result = build_response(real_event(group_configuration), ADMIN_CLIENT)

    assert not result["response"].get("claimsAndScopeOverrideDetails")
    assert added_claims(result) == []


@pytest.mark.parametrize("attributes", [{}, {"custom:tenant_id": None}, {"custom:tenant_id": ""}])
def test_missing_or_empty_tenant_attribute_adds_no_claim(attributes):
    result = build_response(real_event({"groupsToOverride": ["CUSTOMER"]}, attributes=attributes), ADMIN_CLIENT)

    assert added_claims(result) == []


@pytest.mark.parametrize(
    "field,value",
    [("userAttributes", None), ("groupConfiguration", None), ("userAttributes", "not-an-object")],
)
def test_null_nested_request_fields_are_optional(field, value):
    event = real_event({"groupsToOverride": ["CUSTOMER"]})
    event["request"][field] = value

    assert added_claims(build_response(event, ADMIN_CLIENT)) == []


@pytest.mark.parametrize("caller_context", [None, {}, {"clientId": None}])
def test_missing_caller_context_still_blocks_global_admin(caller_context):
    event = real_event({"groupsToOverride": ["GLOBAL_ADMIN"]})
    event["callerContext"] = caller_context

    with pytest.raises(AdminClientRequired):
        build_response(event, ADMIN_CLIENT)


def test_null_response_is_replaced():
    event = real_event({"groupsToOverride": ["CUSTOMER"]}, attributes={"custom:tenant_id": TENANT})
    event["response"] = None

    assert added_claims(build_response(event, ADMIN_CLIENT)) == ["tenant_id"]


def test_null_entries_in_groups_are_ignored():
    event = real_event({"groupsToOverride": [None, "CUSTOMER"]}, attributes={"custom:tenant_id": TENANT})

    assert added_claims(build_response(event, ADMIN_CLIENT)) == ["tenant_id"]
