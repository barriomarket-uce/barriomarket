# -----------------------------------------------------------------------------
# Identity: Cognito user pool (Essentials) + Pre Token Generation V2 Lambda (ADR-014)
# -----------------------------------------------------------------------------
# The pool lives in the persistent stack, so its issuer and signing keys stay the same
# across ephemeral QA/PROD cycles and Kong OSS can validate access tokens with a fixed
# public key. Nothing here is billed while idle (Essentials free tier: 10,000 MAU).
# Seed users are created by scripts/academy/bootstrap.sh after the apply.

locals {
  user_pool_name           = "bm-academy-users"
  pre_token_lambda_name    = "bm-pre-token-generation"
  pre_token_lambda_src_dir = "${path.module}/../../../lambda/pre-token-generation"
  # The pool needs the Lambda ARN, the Lambda needs the bm-admin client id and the client
  # needs the pool. The ARN is built from its known name to break that cycle; Terraform
  # creates the function right after the client, before any sign-in can happen.
  pre_token_lambda_arn = "arn:aws:lambda:${var.region}:${local.account_id}:function:${local.pre_token_lambda_name}"
  issuer               = "https://cognito-idp.${var.region}.amazonaws.com/${aws_cognito_user_pool.main.id}"
  groups = {
    GLOBAL_ADMIN = "Platform administrators: TOTP MFA required, bm-admin client only."
    TENANT_OWNER = "Owner of a merchant (tenant)."
    TENANT_STAFF = "Staff of a merchant (tenant)."
    CUSTOMER     = "End customer placing orders."
    COURIER      = "Delivery courier."
  }
}

resource "aws_cognito_user_pool" "main" {
  name                = local.user_pool_name
  user_pool_tier      = "ESSENTIALS"
  deletion_protection = "INACTIVE" # lab accounts are disposable: the pool must be destroyable
  mfa_configuration   = "OPTIONAL"

  # MFA is optional per pool; GLOBAL_ADMIN accounts get TOTP enabled and preferred when they
  # are created (scripts/academy/Register-AdminTotp.ps1). No SMS or e-mail MFA.
  software_token_mfa_configuration {
    enabled = true
  }

  username_configuration {
    case_sensitive = false
  }

  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  password_policy {
    minimum_length                   = 12
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 1
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "admin_only"
      priority = 1
    }
  }

  schema {
    name                     = "tenant_id"
    attribute_data_type      = "String"
    mutable                  = true
    developer_only_attribute = false
    required                 = false

    string_attribute_constraints {
      min_length = 1
      max_length = 64
    }
  }

  lambda_config {
    pre_token_generation_config {
      lambda_arn     = local.pre_token_lambda_arn
      lambda_version = "V2_0"
    }
  }
}

resource "aws_cognito_user_group" "role" {
  for_each = local.groups

  name         = each.key
  description  = each.value
  user_pool_id = aws_cognito_user_pool.main.id
}

# Apps, the k6 smoke test and load tests: direct sign-in with user/password or SRP.
resource "aws_cognito_user_pool_client" "bm_api" {
  name                          = "bm-api"
  user_pool_id                  = aws_cognito_user_pool.main.id
  generate_secret               = false
  explicit_auth_flows           = ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true
  read_attributes               = ["email", "email_verified", "custom:tenant_id"]
  # custom:tenant_id is deliberately not writable: a user must never move to another tenant.
  write_attributes = ["email"]
}

# Administration console: OAuth authorization code + PKCE through managed login only.
# Without aws.cognito.signin.user.admin the user cannot change their own MFA settings.
resource "aws_cognito_user_pool_client" "bm_admin" {
  name                                 = "bm-admin"
  user_pool_id                         = aws_cognito_user_pool.main.id
  generate_secret                      = false
  explicit_auth_flows                  = ["ALLOW_REFRESH_TOKEN_AUTH"]
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  supported_identity_providers         = ["COGNITO"]
  callback_urls                        = var.admin_callback_urls
  logout_urls                          = var.admin_callback_urls
  prevent_user_existence_errors        = "ENABLED"
  enable_token_revocation              = true
  read_attributes                      = ["email", "email_verified", "custom:tenant_id"]
  write_attributes                     = ["email"]
}

resource "aws_cognito_user_pool_domain" "main" {
  domain                = "bm-academy-${local.account_id}"
  user_pool_id          = aws_cognito_user_pool.main.id
  managed_login_version = 2
}

# Managed login (v2) needs a branding style per client; Cognito's defaults are enough.
resource "aws_cognito_managed_login_branding" "bm_admin" {
  user_pool_id                = aws_cognito_user_pool.main.id
  client_id                   = aws_cognito_user_pool_client.bm_admin.id
  use_cognito_provided_values = true
}

# --- Pre Token Generation V2 Lambda (LabRole, same pattern as bm-backup-manifest) -----

data "archive_file" "pre_token_generation" {
  type        = "zip"
  output_path = "${path.module}/.build/pre-token-generation.zip"

  dynamic "source" {
    for_each = toset(["handler.py", "claims.py"])

    content {
      filename = source.value
      content  = file("${local.pre_token_lambda_src_dir}/${source.value}")
    }
  }
}

resource "aws_cloudwatch_log_group" "pre_token_generation" {
  #checkov:skip=CKV_AWS_158:AWS-managed encryption is enough; a customer KMS key is billed monthly and the logs hold no personal data.
  #checkov:skip=CKV_AWS_338:Short retention on purpose: the lab budget is capped and these logs only trace token issuance.
  name              = "/aws/lambda/${local.pre_token_lambda_name}"
  retention_in_days = var.lambda_log_retention_days
}

resource "aws_lambda_function" "pre_token_generation" {
  #checkov:skip=CKV_AWS_50:X-Ray tracing is not needed for a single-step function and LabRole permissions for X-Ray are not guaranteed in the lab.
  #checkov:skip=CKV_AWS_116:No DLQ: Cognito invokes the trigger synchronously and fails the sign-in on error; there is nothing to retry.
  #checkov:skip=CKV_AWS_117:The function calls no AWS or network endpoint; a VPC attachment would need the ephemeral VPC, which does not exist while the lab is idle.
  #checkov:skip=CKV_AWS_173:Environment variables hold no secrets (the bm-admin client id is public).
  #checkov:skip=CKV_AWS_272:Code signing needs an AWS Signer profile and IAM setup that the Learner Lab does not allow.
  #checkov:skip=CKV_AWS_115:Reserved concurrency is not set because Learner Lab accounts have a very low regional concurrency limit that reservations would exhaust.
  function_name    = local.pre_token_lambda_name
  description      = "Cognito Pre Token Generation V2: tenant_id claim and GLOBAL_ADMIN only through bm-admin."
  role             = data.aws_iam_role.lab.arn
  runtime          = "python3.12"
  architectures    = ["arm64"]
  handler          = "handler.lambda_handler"
  filename         = data.archive_file.pre_token_generation.output_path
  source_code_hash = data.archive_file.pre_token_generation.output_base64sha256
  memory_size      = 128
  timeout          = 5

  environment {
    variables = {
      ADMIN_CLIENT_ID = aws_cognito_user_pool_client.bm_admin.id
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.pre_token_generation.name
  }
}

resource "aws_lambda_permission" "cognito_invoke_pre_token_generation" {
  statement_id   = "AllowCognitoInvoke"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.pre_token_generation.function_name
  principal      = "cognito-idp.amazonaws.com"
  source_arn     = aws_cognito_user_pool.main.arn
  source_account = local.account_id
}
