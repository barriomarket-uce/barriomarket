# Single RDS instance with 13 role-isolated schemas (infra/sql/bm-schemas.sql), ADR-013.

resource "random_password" "db_admin" {
  length  = 24
  special = false
}

resource "aws_db_subnet_group" "this" {
  name       = "${var.name}-db"
  subnet_ids = module.vpc.private_subnets
}

resource "aws_security_group" "rds" {
  #checkov:skip=CKV_AWS_382:RDS never initiates connections; the default all-egress rule is kept so Terraform does not fight AWS defaults, and ingress is limited to the EKS security group.
  name        = "${var.name}-rds"
  description = "PostgreSQL only from the EKS nodes"
  vpc_id      = module.vpc.vpc_id

  ingress {
    description     = "PostgreSQL from the EKS cluster security group"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_eks_cluster.this.vpc_config[0].cluster_security_group_id]
  }

  egress {
    description = "All outbound traffic"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "${var.name}-rds"
  }
}

resource "aws_db_instance" "this" {
  #checkov:skip=CKV_AWS_157:Single-AZ by design (ADR-013): Multi-AZ doubles the hourly cost and the lab budget is capped at USD 20.
  #checkov:skip=CKV_AWS_118:Enhanced monitoring needs a dedicated IAM role, which the Learner Lab does not allow creating.
  #checkov:skip=CKV_AWS_129:CloudWatch log exports are billed per GB; the database lives only during an ephemeral cycle.
  #checkov:skip=CKV2_AWS_30:Query logging needs a custom parameter group and CloudWatch exports; not worth the cost for a few-hour synthetic-data cycle.
  #checkov:skip=CKV_AWS_161:Services authenticate with per-schema roles stored as Kubernetes Secrets; IAM auth would need IRSA, which the lab does not allow.
  #checkov:skip=CKV_AWS_293:The instance is destroyed by down.sh at the end of every cycle; deletion protection would block it (a pg_dump backup runs first).
  #checkov:skip=CKV_AWS_353:Performance Insights is disabled to keep the cycle within the lab budget.
  identifier                   = "${var.name}-pg"
  engine                       = "postgres"
  engine_version               = var.postgres_version
  instance_class               = "db.t4g.micro"
  allocated_storage            = 20
  storage_type                 = "gp3"
  storage_encrypted            = true
  db_name                      = "barriomarket"
  username                     = "bm_admin"
  password                     = random_password.db_admin.result
  multi_az                     = false
  publicly_accessible          = false
  db_subnet_group_name         = aws_db_subnet_group.this.name
  vpc_security_group_ids       = [aws_security_group.rds.id]
  backup_retention_period      = 1
  skip_final_snapshot          = true
  copy_tags_to_snapshot        = true
  deletion_protection          = false
  apply_immediately            = true
  auto_minor_version_upgrade   = true
  performance_insights_enabled = false
}
