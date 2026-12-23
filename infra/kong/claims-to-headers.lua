-- Kong post-function (access phase) that turns the claims of a Cognito access token into
-- identity headers for the microservices (ADR-014). Single source: scripts/academy/up.sh
-- renders it into the KongPlugin bm-claims (infra/k8s/academy/kong-plugins.yaml) and
-- scripts/academy/test-kong-gateway.sh into the declarative config of the local kong:3.9 test.
--
-- Runs after the jwt plugin (post-function has the lowest priority), so the signature
-- (RS256 with the access-token key of the pool) and exp are already verified. It:
--   1. removes X-Tenant-Id, X-User-Id, X-User-Groups and X-User-Scope sent by the client;
--   2. answers 401 unless token_use is "access" and client_id is bm-api or bm-admin;
--   3. sets those headers from tenant_id, sub, cognito:groups (comma separated) and scope.
--
-- Kong 3.9 sandbox (untrusted_lua = sandbox): the serverless plugins expose kong and ngx,
-- so ngx.decode_base64 is available; JSON needs require("cjson.safe"), which is the only
-- module allowed in infra/helm/values/academy/kong.yaml (untrusted_lua_sandbox_requires).
-- The two placeholders below are replaced with the app client ids before loading.

local cjson = require("cjson.safe")

local ALLOWED_CLIENTS = {
  ["__BM_API_CLIENT_ID__"] = true,
  ["__BM_ADMIN_CLIENT_ID__"] = true,
}
local IDENTITY_HEADERS = { "X-Tenant-Id", "X-User-Id", "X-User-Groups", "X-User-Scope" }

local function base64url_decode(value)
  local padded = value:gsub("-", "+"):gsub("_", "/")
  local remainder = #padded % 4
  if remainder > 0 then
    padded = padded .. string.rep("=", 4 - remainder)
  end
  return ngx.decode_base64(padded)
end

local function claims_of(token)
  if type(token) ~= "string" then
    return nil
  end
  local payload = token:match("^[%w_-]+%.([%w_-]+)%.[%w_-]+$")
  if not payload then
    return nil
  end
  local json = base64url_decode(payload)
  if not json then
    return nil
  end
  local claims = cjson.decode(json)
  if type(claims) ~= "table" then
    return nil
  end
  return claims
end

local function unauthorized(message)
  return kong.response.exit(401, { message = message })
end

return function()
  for _, name in ipairs(IDENTITY_HEADERS) do
    kong.service.request.clear_header(name)
  end

  local claims = claims_of(kong.ctx.shared.authenticated_jwt_token)
  if not claims then
    return unauthorized("Unauthorized")
  end
  if claims.token_use ~= "access" then
    return unauthorized("An access token is required")
  end
  if not ALLOWED_CLIENTS[claims.client_id] then
    return unauthorized("Unknown client")
  end
  if type(claims.sub) ~= "string" or claims.sub == "" then
    return unauthorized("Unauthorized")
  end

  kong.service.request.set_header("X-User-Id", claims.sub)
  if type(claims.tenant_id) == "string" and claims.tenant_id ~= "" then
    kong.service.request.set_header("X-Tenant-Id", claims.tenant_id)
  end
  local groups = claims["cognito:groups"]
  if type(groups) == "table" and #groups > 0 then
    kong.service.request.set_header("X-User-Groups", table.concat(groups, ","))
  end
  if type(claims.scope) == "string" and claims.scope ~= "" then
    kong.service.request.set_header("X-User-Scope", claims.scope)
  end
end
