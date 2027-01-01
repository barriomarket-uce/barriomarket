# The Learner Lab forbids creating IAM roles, policies and OIDC providers:
# the cluster, the nodes and (through the node credentials) the pods use the existing LabRole (ADR-013).
data "aws_iam_role" "lab" {
  name = "LabRole"
}

resource "aws_eks_cluster" "this" {
  #checkov:skip=CKV_AWS_37:Control plane logs are billed in CloudWatch per GB; the lab budget is capped at USD 20 and the cluster lives a few hours per cycle.
  #checkov:skip=CKV_AWS_38:QA has no VPN, bastion or NAT: kubectl and port-forward reach the API from the developer laptop, whose public IP changes between sessions.
  #checkov:skip=CKV_AWS_39:Same reason as CKV_AWS_38; the private endpoint is also enabled for the nodes.
  #checkov:skip=CKV_AWS_58:Envelope encryption needs a customer KMS key, billed monthly after every ephemeral cycle; secrets hold synthetic lab data only.
  name     = var.name
  version  = var.kubernetes_version
  role_arn = data.aws_iam_role.lab.arn

  vpc_config {
    subnet_ids              = concat(module.vpc.private_subnets, module.vpc.public_subnets)
    endpoint_public_access  = true
    endpoint_private_access = true
  }

  access_config {
    authentication_mode                         = "API_AND_CONFIG_MAP"
    bootstrap_cluster_creator_admin_permissions = true
  }

  # Avoids the extended support charge (USD 0.60/h instead of USD 0.10/h).
  upgrade_policy {
    support_type = "STANDARD"
  }
}

resource "aws_eks_addon" "vpc_cni" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "vpc-cni"
  resolve_conflicts_on_create = "OVERWRITE"

  # Prefix delegation raises the pod density of t3.medium nodes;
  # the network policy agent enforces the NetworkPolicies of ADR-013 (IMDS blocking).
  configuration_values = jsonencode({
    enableNetworkPolicy = "true"
    env = {
      ENABLE_PREFIX_DELEGATION = "true"
      WARM_PREFIX_TARGET       = "1"
    }
  })
}

resource "aws_eks_addon" "kube_proxy" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "kube-proxy"
  resolve_conflicts_on_create = "OVERWRITE"
}

resource "aws_launch_template" "nodes" {
  #checkov:skip=CKV_AWS_341:Hop limit 2 is required: without IRSA the pods that need AWS use the node credentials (LabRole); a NetworkPolicy limits IMDS to pods labelled aws-access (ADR-013).
  name_prefix = "${var.name}-ng-"

  # IMDSv2 only; hop limit 2 lets pods reach the node credentials (LabRole),
  # restricted by NetworkPolicy to pods labelled aws-access: "true".
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 2
  }

  # AL2023 nodeadm NodeConfig, merged by EKS with its own bootstrap configuration
  # (the launch template sets no AMI, so EKS keeps generating the cluster details).
  # Without it, kubelet uses the ENI-based limit (17 pods on t3.medium) even with prefix
  # delegation; 110 is the value recommended for instances with fewer than 30 vCPUs.
  # kubelet.config.maxPods overrides the pod limit only: nodeadm still computes
  # kubeReserved from the ENI-based value (11 Mi * 17 + 255 Mi = 442 Mi), which matches the
  # real density of the academy profiles (about 15-20 pods per node). maxPodsExpression
  # would reserve 1465 Mi per node and the platform would no longer fit in QA (§13.4).
  user_data = base64encode(<<-EOT
    MIME-Version: 1.0
    Content-Type: multipart/mixed; boundary="//"

    --//
    Content-Type: application/node.eks.aws

    ---
    apiVersion: node.eks.aws/v1alpha1
    kind: NodeConfig
    spec:
      kubelet:
        config:
          maxPods: ${var.node_max_pods}

    --//--
  EOT
  )

  block_device_mappings {
    device_name = "/dev/xvda"

    ebs {
      volume_size           = 30
      volume_type           = "gp3"
      encrypted             = true
      delete_on_termination = true
    }
  }

  tag_specifications {
    resource_type = "instance"

    tags = {
      Name = "${var.name}-node"
    }
  }
}

resource "aws_eks_node_group" "default" {
  cluster_name    = aws_eks_cluster.this.name
  node_group_name = "${var.name}-ng"
  node_role_arn   = data.aws_iam_role.lab.arn
  subnet_ids      = var.nodes_in_public_subnets ? module.vpc.public_subnets : module.vpc.private_subnets
  ami_type        = startswith(var.node_instance_type, "t4g") ? "AL2023_ARM_64_STANDARD" : "AL2023_x86_64_STANDARD"
  instance_types  = [var.node_instance_type]
  capacity_type   = "ON_DEMAND"

  scaling_config {
    min_size     = var.node_min
    desired_size = var.node_desired
    max_size     = var.node_max
  }

  # MINIMAL takes a node out before it starts another one. By default an update adds up to 2 nodes per zone, and the
  # lab ends the instances above 9 (ADR-013).
  update_config {
    max_unavailable = 1
    update_strategy = "MINIMAL"
  }

  launch_template {
    id      = aws_launch_template.nodes.id
    version = aws_launch_template.nodes.latest_version
  }

  labels = {
    "barriomarket/profile" = "academy"
  }

  # Cluster Autoscaler (PROD profile) changes the desired size between min and max; a later
  # apply must not undo it (ADR-013).
  lifecycle {
    ignore_changes = [scaling_config[0].desired_size]
  }

  # The CNI must exist before the nodes join, otherwise they never become Ready.
  depends_on = [aws_eks_addon.vpc_cni, aws_eks_addon.kube_proxy]
}

resource "aws_eks_addon" "coredns" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "coredns"
  resolve_conflicts_on_create = "OVERWRITE"

  depends_on = [aws_eks_node_group.default]
}

# No service_account_role_arn: the driver uses the node credentials (LabRole).
resource "aws_eks_addon" "ebs_csi" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "aws-ebs-csi-driver"
  resolve_conflicts_on_create = "OVERWRITE"

  depends_on = [aws_eks_node_group.default]
}
