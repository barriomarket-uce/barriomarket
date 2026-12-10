data "aws_availability_zones" "available" {
  #checkov:skip=CKV_AWS_394:The stack always takes the first 2 zones (slice below); pinning zone names could select a zone that a given Learner Lab account cannot use.
  state = "available"
}

locals {
  # EKS requires subnets in at least 2 AZs; nodes are spread across both.
  azs = slice(data.aws_availability_zones.available.names, 0, 2)

  all_route_table_ids = concat(module.vpc.private_route_table_ids, module.vpc.public_route_table_ids)
}

module "vpc" {
  #checkov:skip=CKV_TF_1:Terraform Registry source pinned by version; commit hashes apply to git sources only.
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 6.0"

  name = "${var.name}-vpc"
  cidr = "10.40.0.0/16"
  azs  = local.azs

  public_subnets  = ["10.40.0.0/20", "10.40.16.0/20"]
  private_subnets = ["10.40.32.0/19", "10.40.64.0/19"]

  # QA: nodes in public subnets with public IPs and no NAT.
  # PROD: nodes in private subnets behind a single NAT Gateway.
  map_public_ip_on_launch = true
  enable_nat_gateway      = !var.nodes_in_public_subnets
  single_nat_gateway      = true
  enable_dns_hostnames    = true
  enable_dns_support      = true

  public_subnet_tags = {
    "kubernetes.io/role/elb" = "1"
  }
  private_subnet_tags = {
    "kubernetes.io/role/internal-elb" = "1"
  }
}

# Only the free Gateway Endpoints: S3 (ECR layers, backups) and DynamoDB (tracking history).
# Interface endpoints are billed per hour and are intentionally not created.
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = module.vpc.vpc_id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = local.all_route_table_ids

  tags = {
    Name = "${var.name}-s3"
  }
}

resource "aws_vpc_endpoint" "dynamodb" {
  vpc_id            = module.vpc.vpc_id
  service_name      = "com.amazonaws.${var.region}.dynamodb"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = local.all_route_table_ids

  tags = {
    Name = "${var.name}-dynamodb"
  }
}
