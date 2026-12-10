"""Domain rules of the Pre Token Generation trigger (event version V2_0).

Pure functions without AWS dependencies, so they can be unit tested directly:
  - the user attribute custom:tenant_id is copied to the access token as the
    claim tenant_id (the ID token is left untouched);
  - a member of GLOBAL_ADMIN may only obtain tokens through the bm-admin app
    client (managed login with TOTP and without the
    aws.cognito.signin.user.admin scope), so an administrator can never hold a
    token that lets them turn off their own MFA (ADR-014).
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


def _groups(event: dict[str, Any]) -> list[str]:
    group_configuration = event.get("request", {}).get("groupConfiguration") or {}
    return list(group_configuration.get("groupsToOverride") or [])


def build_response(event: dict[str, Any], admin_client_id: str) -> dict[str, Any]:
    """Returns the event with its response filled in, or raises to fail the authentication."""
    if not admin_client_id:
        raise ValueError("The bm-admin client id is not configured")
    if str(event.get("version")) not in SUPPORTED_VERSIONS:
        raise InvalidTriggerEvent(f"Unsupported trigger event version: {event.get('version')!r}")
    if not isinstance(event.get("request"), dict):
        raise InvalidTriggerEvent("The trigger event has no request")

    client_id = (event.get("callerContext") or {}).get("clientId")
    if GLOBAL_ADMIN_GROUP in _groups(event) and client_id != admin_client_id:
        raise AdminClientRequired("GLOBAL_ADMIN users must sign in through the bm-admin client")

    claims: dict[str, str] = {}
    tenant_id = (event["request"].get("userAttributes") or {}).get(TENANT_ATTRIBUTE)
    if tenant_id:
        claims[TENANT_CLAIM] = tenant_id

    response = dict(event.get("response") or {})
    if claims:
        response["claimsAndScopeOverrideDetails"] = {
            "accessTokenGeneration": {"claimsToAddOrOverride": claims},
        }
    return {**event, "response": response}
