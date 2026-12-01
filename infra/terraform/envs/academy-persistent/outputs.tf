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
