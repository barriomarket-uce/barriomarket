# TFLint configuration shared by every Terraform stack under infra/terraform.
# Run per stack: tflint --chdir=<stack> --config="$PWD/.tflint.hcl"

config {
  call_module_type = "local"
}

plugin "terraform" {
  enabled = true
  preset  = "recommended"
}

plugin "aws" {
  enabled = true
  version = "0.50.0"
  source  = "github.com/terraform-linters/tflint-ruleset-aws"
}
