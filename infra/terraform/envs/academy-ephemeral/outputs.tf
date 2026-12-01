output "cluster_name" {
  description = "EKS cluster name, used by aws eks update-kubeconfig."
  value       = aws_eks_cluster.this.name
}

output "vpc_id" {
  description = "VPC ID, used by down.sh to look for orphaned load balancers and ENIs."
  value       = module.vpc.vpc_id
}

output "rds_endpoint" {
  description = "RDS PostgreSQL hostname."
  value       = aws_db_instance.this.address
}

output "rds_admin_password" {
  description = "Master password of bm_admin; only used to run bm-schemas.sql."
  value       = random_password.db_admin.result
  sensitive   = true
}
