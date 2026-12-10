variable "region" {
  description = "AWS region (the Learner Lab only allows us-east-1)."
  type        = string
  default     = "us-east-1"
}

variable "name" {
  description = "Name prefix for the cluster, VPC, node group and database."
  type        = string
  default     = "bm-academy"
}

variable "kubernetes_version" {
  description = "EKS version in STANDARD support. up.sh detects it with aws eks describe-cluster-versions."
  type        = string
  default     = "1.35"
}

variable "node_instance_type" {
  description = "Node instance type: t3.medium (x86_64) or t4g.medium (ARM Graviton). The lab caps instances at medium."
  type        = string
  default     = "t3.medium"

  validation {
    condition     = contains(["t3.medium", "t4g.medium"], var.node_instance_type)
    error_message = "The node_instance_type must be t3.medium or t4g.medium (AWS Academy limit)."
  }
}

variable "node_min" {
  description = "Minimum number of nodes in the managed node group."
  type        = number
  default     = 2
}

variable "node_desired" {
  description = "Desired number of nodes (2 for QA, 3 for PROD)."
  type        = number
  default     = 3
}

variable "node_max" {
  description = "Maximum number of nodes in the managed node group."
  type        = number
  default     = 4
}

variable "node_max_pods" {
  description = "kubelet maxPods per node. With VPC CNI prefix delegation the recommended value for instances with fewer than 30 vCPUs is 110."
  type        = number
  default     = 110

  validation {
    condition     = var.node_max_pods >= 17 && var.node_max_pods <= 110
    error_message = "The node_max_pods must be between 17 (ENI limit of a medium instance) and 110."
  }
}

variable "nodes_in_public_subnets" {
  description = "true = QA (nodes in public subnets, no NAT Gateway); false = PROD (private nodes behind 1 NAT Gateway)."
  type        = bool
  default     = false
}

variable "postgres_version" {
  description = "RDS PostgreSQL major version."
  type        = string
  default     = "16"
}
