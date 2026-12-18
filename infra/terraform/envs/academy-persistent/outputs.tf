output "ecr_registry" {
  description = "ECR registry host used to tag and push images."
  value       = "${local.account_id}.dkr.ecr.${var.region}.amazonaws.com"
}

output "ecr_repository_urls" {
  description = "Repository URL per microservice."
  value       = { for name, repo in aws_ecr_repository.svc : name => repo.repository_url }
}

output "artifacts_bucket" {
  description = "S3 bucket for artifacts and database backups."
  value       = aws_s3_bucket_versioning.artifacts.bucket
}

output "tracking_table" {
  description = "DynamoDB table holding courier tracking history."
  value       = aws_dynamodb_table.tracking_history.name
}

output "backup_manifest_function" {
  description = "Lambda that writes a manifest to catalog/backups/ for each object created under backups/."
  value       = aws_lambda_function.backup_manifest.function_name
}

output "glue_database" {
  description = "Glue database holding the backup_manifests table."
  value       = aws_glue_catalog_database.backups.name
}

output "athena_workgroup" {
  description = "Athena workgroup for queries over the backup manifests."
  value       = aws_athena_workgroup.academy.name
}

output "user_pool_id" {
  description = "Cognito user pool that issues the platform tokens (ADR-014)."
  value       = aws_cognito_user_pool.main.id
}

output "issuer" {
  description = "Token issuer (iss); also the key of the Kong jwt credential."
  value       = local.issuer
}

output "bm_api_client_id" {
  description = "Public app client for apps, the k6 smoke test and load tests (USER_PASSWORD_AUTH, SRP, refresh)."
  value       = aws_cognito_user_pool_client.bm_api.id
}

output "bm_admin_client_id" {
  description = "Public app client for the administration console (authorization code + PKCE, managed login)."
  value       = aws_cognito_user_pool_client.bm_admin.id
}

output "managed_login_domain" {
  description = "Base URL of the managed login (Cognito prefix domain)."
  value       = "https://${aws_cognito_user_pool_domain.main.domain}.auth.${var.region}.amazoncognito.com"
}

output "demo_tenant_id" {
  description = "Tenant of the seed users created by bootstrap.sh."
  value       = var.demo_tenant_id
}
