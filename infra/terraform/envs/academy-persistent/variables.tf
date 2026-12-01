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
  description = "Microservices that publish a container image to ECR (one repository each)."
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
    "billing-sri-acl",
    "bff-graphql",
    "notification-service",
    "reporting-service",
    "ai-vision-service",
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
