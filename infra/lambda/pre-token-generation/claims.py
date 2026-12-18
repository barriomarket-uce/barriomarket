"""Domain rules of the Pre Token Generation trigger (event version V2_0).

Pure functions without AWS dependencies, so they can be unit tested directly:
  - the user attribute custom:tenant_id is copied to the access token as the
    claim tenant_id (the ID token is left untouched);
  - a member of GLOBAL_ADMIN may only obtain tokens through the bm-admin app
    client (managed login with TOTP and without the
    aws.cognito.signin.user.admin scope), so an administrator can never hold a
    token that lets them turn off their own MFA (ADR-014).

Every nested field of the event is optional: Cognito sends null for absent
parts (for example response.claimsAndScopeOverrideDetails, or
groupConfiguration.groupsToOverride for a user without groups).
"""

from __future__ import annotations

from typing import Any

TENANT_ATTRIBUTE = "custom:tenant_id"
TENANT_CLAIM = "tenant_id"
GLOBAL_ADMIN_GROUP = "GLOBAL_ADMIN"
SUPPORTED_VERSIONS = frozenset({"2", "3"})


class AdminClientRequired(Exception):
    """A GLOBAL_ADMIN tried to authenticate through a client other than bm-admin."""


class InvalidTriggerEvent(Exception):
    """The event is not a Pre Token Generation V2 event."""


def _mapping(value: Any) -> dict[str, Any]:
    """The value when it is a JSON object; an empty one for null or any other type."""
    return value if isinstance(value, dict) else {}


def _groups(request: dict[str, Any]) -> list[str]:
    groups = _mapping(request.get("groupConfiguration")).get("groupsToOverride")
    return [group for group in groups if isinstance(group, str)] if isinstance(groups, list) else []


def build_response(event: dict[str, Any], admin_client_id: str) -> dict[str, Any]:
    """Returns the event with its response filled in, or raises to fail the authentication."""
    if not admin_client_id:
        raise ValueError("The bm-admin client id is not configured")
    if str(event.get("version")) not in SUPPORTED_VERSIONS:
        raise InvalidTriggerEvent(f"Unsupported trigger event version: {event.get('version')!r}")
    request = event.get("request")
    if not isinstance(request, dict):
        raise InvalidTriggerEvent("The trigger event has no request")

    client_id = _mapping(event.get("callerContext")).get("clientId")
    if GLOBAL_ADMIN_GROUP in _groups(request) and client_id != admin_client_id:
        raise AdminClientRequired("GLOBAL_ADMIN users must sign in through the bm-admin client")

    claims: dict[str, str] = {}
    tenant_id = _mapping(request.get("userAttributes")).get(TENANT_ATTRIBUTE)
    if isinstance(tenant_id, str) and tenant_id:
        claims[TENANT_CLAIM] = tenant_id

    response = dict(_mapping(event.get("response")))
    if claims:
        response["claimsAndScopeOverrideDetails"] = {
            "accessTokenGeneration": {"claimsToAddOrOverride": claims},
        }
    return {**event, "response": response}


def added_claims(result: dict[str, Any]) -> list[str]:
    """Names of the claims a response adds to the access token (for logging)."""
    details = _mapping(_mapping(result.get("response")).get("claimsAndScopeOverrideDetails"))
    added = _mapping(_mapping(details.get("accessTokenGeneration")).get("claimsToAddOrOverride"))
    return sorted(added)
