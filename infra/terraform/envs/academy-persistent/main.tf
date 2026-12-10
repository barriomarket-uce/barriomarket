data "aws_caller_identity" "current" {}

# The Learner Lab forbids creating IAM roles: every Lambda of this stack runs with LabRole (ADR-013).
data "aws_iam_role" "lab" {
  name = "LabRole"
}

locals {
  account_id = data.aws_caller_identity.current.account_id
  # Created by scripts/academy/bootstrap.sh with the AWS CLI (see the S3 section below).
  artifacts_bucket = "bm-academy-artifacts-${local.account_id}"
}

# -----------------------------------------------------------------------------
# ECR: one repository per microservice, scanned on push, last N images kept
# -----------------------------------------------------------------------------

resource "aws_ecr_repository" "svc" {
  #checkov:skip=CKV_AWS_51:Mutable tags let academy-publish.yml be re-run for the same commit SHA without failing; PROD deploys only release tags (REQ-09).
  #checkov:skip=CKV_AWS_136:AES-256 encryption managed by ECR; a customer KMS key is billed monthly and the images hold no secrets.
  for_each = toset(var.services)

  name                 = "barriomarket/${each.value}"
  image_tag_mutability = "MUTABLE"
  # Lab accounts are disposable: allow deleting repositories that still hold images.
  force_delete = true

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "svc" {
  for_each = aws_ecr_repository.svc

  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep only the ${var.ecr_images_to_keep} most recent images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = var.ecr_images_to_keep
      }
      action = { type = "expire" }
    }]
  })
}

# -----------------------------------------------------------------------------
# S3: artifacts and database backups (pg_dump CronJob writes to backups/)
# -----------------------------------------------------------------------------
# The bucket itself is NOT managed here. The Learner Lab service control policy
# denies s3:GetBucketObjectLockConfiguration, which both the aws_s3_bucket
# resource and the aws_s3_bucket data source call on every read. bootstrap.sh
# creates the bucket with the AWS CLI; Terraform only manages its sub-resources,
# addressed by name.

resource "aws_s3_bucket_versioning" "artifacts" {
  bucket = local.artifacts_bucket

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_public_access_block" "artifacts" {
  bucket = local.artifacts_bucket

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "artifacts" {
  bucket = local.artifacts_bucket

  # Lifecycle rules on a versioned bucket must be applied after versioning is enabled.
  depends_on = [aws_s3_bucket_versioning.artifacts]

  rule {
    id     = "expire-backups"
    status = "Enabled"

    filter {
      prefix = "backups/"
    }

    expiration {
      days = var.backups_retention_days
    }

    noncurrent_version_expiration {
      noncurrent_days = 7
    }
  }

  # Bucket-wide: discards parts of multipart uploads that never completed (e.g. an interrupted pg_dump upload).
  rule {
    id     = "abort-incomplete-uploads"
    status = "Enabled"

    filter {}

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  # Manifests expire with the backups they describe, so the catalog never lists deleted backups.
  rule {
    id     = "expire-backup-manifests"
    status = "Enabled"

    filter {
      prefix = "catalog/backups/"
    }

    expiration {
      days = var.backups_retention_days
    }

    noncurrent_version_expiration {
      noncurrent_days = 7
    }
  }

  rule {
    id     = "expire-athena-results"
    status = "Enabled"

    filter {
      prefix = "athena-results/"
    }

    expiration {
      days = var.athena_results_retention_days
    }

    noncurrent_version_expiration {
      noncurrent_days = 1
    }
  }
}

# -----------------------------------------------------------------------------
# DynamoDB: courier tracking history (written by tracking-service)
# -----------------------------------------------------------------------------

resource "aws_dynamodb_table" "tracking_history" {
  #checkov:skip=CKV_AWS_119:Encrypted at rest with the AWS-owned key; a customer KMS key is billed monthly and the table holds synthetic tracking data only.
  name         = "bm-tracking-history"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "tripId"
  range_key    = "ts"

  attribute {
    name = "tripId"
    type = "S"
  }

  attribute {
    name = "ts"
    type = "N"
  }

  # Items carry an epoch-seconds expiresAt attribute and are removed automatically.
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }
}
