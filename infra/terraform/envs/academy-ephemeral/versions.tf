# Ephemeral AWS Academy stack: VPC, EKS (LabRole) and RDS.
# Created by scripts/academy/up.sh and destroyed by scripts/academy/down.sh on every QA/PROD cycle.

terraform {
  required_version = ">= 1.10.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Partial backend configuration: bucket, key, region and use_lockfile
  # are passed by scripts/academy/up.sh and down.sh at init time.
  backend "s3" {}
}

# All resources run under the Learner Lab session (LabRole); no IAM resources are created.
provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project = "barriomarket"
      Profile = "aws-academy"
      Stack   = "ephemeral"
    }
  }
}
