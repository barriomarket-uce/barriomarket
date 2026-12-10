# Persistent AWS Academy stack: kept across ephemeral QA/PROD cycles.
# Applied once per Learner Lab account by scripts/academy/bootstrap.sh.

terraform {
  required_version = ">= 1.10.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }

  # Partial backend configuration: bucket, key, region and use_lockfile
  # are passed by scripts/academy/bootstrap.sh at init time.
  backend "s3" {}
}

# All resources run under the Learner Lab session (LabRole); no IAM resources are created.
provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project = "barriomarket"
      Profile = "aws-academy"
      Stack   = "persistent"
    }
  }
}
