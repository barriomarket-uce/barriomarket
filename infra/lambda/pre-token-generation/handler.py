"""Cognito adapter of the Pre Token Generation trigger (V2_0).

Runs with LabRole as its execution role. The bm-admin client id arrives in the
ADMIN_CLIENT_ID environment variable. Raising an exception makes Cognito fail
the authentication, which is how a GLOBAL_ADMIN is kept out of every client but
bm-admin. Logs carry no personal data (no username, e-mail or token).
"""

from __future__ import annotations

import logging
import os
from typing import Any

from claims import AdminClientRequired, build_response

logger = logging.getLogger()
logger.setLevel(logging.INFO)


def lambda_handler(event: dict, context: Any = None) -> dict:
    trigger = event.get("triggerSource", "unknown")
    client_id = (event.get("callerContext") or {}).get("clientId", "unknown")
    try:
        result = build_response(event, os.environ.get("ADMIN_CLIENT_ID", ""))
    except AdminClientRequired:
        logger.warning("Denied GLOBAL_ADMIN token: trigger=%s client=%s", trigger, client_id)
        raise
    added = sorted(
        result["response"]
        .get("claimsAndScopeOverrideDetails", {})
        .get("accessTokenGeneration", {})
        .get("claimsToAddOrOverride", {})
    )
    logger.info("Token claims added: trigger=%s client=%s claims=%s", trigger, client_id, added)
    return result
