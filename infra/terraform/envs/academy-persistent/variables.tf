variable "region" {
  description = "AWS region of the Learner Lab (the lab only allows us-east-1)."
  type        = string
  default     = "us-east-1"

  validation {
    condition     = var.region == "us-east-1"
    error_message = "AWS Academy Learner Lab resources must be created in us-east-1."
  }
}

variable "services" {
  description = "Microservices and web app that publish a container image to ECR (one repository each)."
  type        = list(string)
  default = [
    "auth-tenant-service",
    "order-command-service",
    "order-query-service",
    "payment-service",
    "inventory-service",
    "merchant-ops-service",
    "fleet-dispatch-engine",
    "tracking-service",
    "catalog-service",
    "catalog-cms",
    "billing-sri-acl",
    "bff-graphql",
    "notification-service",
    "reporting-service",
    "ai-vision-service",
    "web",
  ]
}

variable "ecr_images_to_keep" {
  description = "Number of most recent images retained per ECR repository."
  type        = number
  default     = 5
}

variable "backups_retention_days" {
  description = "Days after which objects under backups/ in the artifacts bucket expire."
  type        = number
  default     = 30
}

variable "athena_results_retention_days" {
  description = "Days after which Athena query results under athena-results/ expire."
  type        = number
  default     = 7
}

variable "athena_bytes_scanned_cutoff" {
  description = "Maximum bytes a single Athena query may scan in the bm-academy workgroup (minimum 10 MB)."
  type        = number
  default     = 10485760

  validation {
    condition     = var.athena_bytes_scanned_cutoff >= 10485760
    error_message = "Athena requires a per-query cutoff of at least 10485760 bytes (10 MB)."
  }
}

variable "lambda_log_retention_days" {
  description = "Retention of the backup manifest Lambda log group."
  type        = number
  default     = 14
}

variable "demo_tenant_id" {
  description = <<-EOT
    Fixed UUID of the demonstration tenant. scripts/academy/bootstrap.sh assigns it as
    custom:tenant_id to the seed owner, staff and courier (a customer has no tenant), so tokens, k6 and
    the E2E evidence refer to the same tenant in every Learner Lab account.
  EOT
  type        = string
  default     = "4c89b905-7152-43d5-b67d-faed95558432"

  validation {
    condition     = can(regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", var.demo_tenant_id))
    error_message = "demo_tenant_id must be a lowercase UUID."
  }
}

variable "admin_callback_urls" {
  description = "Callback and sign-out URLs of the bm-admin client (managed login, authorization code + PKCE)."
  type        = list(string)
  default     = ["http://localhost:5173/callback"]
}
