# GitHub Actions identity for deploying the API to staging.
#
# A job that sets `environment: api-staging` gets an OIDC token whose subject
# is `repo:Bitstachio/everglow:environment:api-staging` (not the branch ref).
# This provider is how IAM checks that token. One provider per account; a
# later production role reuses it.
#
# The job stays on this role. Copilot v1.34.1 calls sts:AssumeRole on
# everglow-staging-EnvManagerRole from whatever credentials it already has
# (sessions.FromRole). If the job has already assumed that role, the second
# assume is a role assuming itself, which IAM denies. This role may assume
# it, the way a laptop deploy does. EnvManagerRole is Copilot's and is
# rewritten by `copilot env deploy`; do not copy its policy here.
#
# Copilot also uses these credentials, before the assume, to read its
# application parameters, describe the everglow-infrastructure stack set,
# and push the image to the everglow/api repository. The service stack
# itself is updated as the env manager role. The workflow reads the staging
# database URL with these credentials too. The OIDC assume skips session
# tags: this trust allows AssumeRoleWithWebIdentity only.

data "aws_iam_role" "staging_env_manager" {
  name = "everglow-staging-EnvManagerRole"
}

resource "aws_iam_openid_connect_provider" "github_actions" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "github_actions_api_staging" {
  name = "github-actions-api-staging"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Federated = aws_iam_openid_connect_provider.github_actions.arn
        }
        Action = "sts:AssumeRoleWithWebIdentity"
        Condition = {
          StringEquals = {
            "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
            "token.actions.githubusercontent.com:sub" = "repo:Bitstachio/everglow:environment:api-staging"
          }
        }
      },
    ]
  })
}

resource "aws_iam_role_policy" "github_actions_api_staging" {
  name = "assume-staging-env-manager"
  role = aws_iam_role.github_actions_api_staging.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "sts:AssumeRole"
        Resource = data.aws_iam_role.staging_env_manager.arn
      },
      {
        # Copilot reads these with the current credentials before it assumes
        # the env manager role. Not the secrets under /copilot/everglow/.
        Effect = "Allow"
        Action = [
          "ssm:GetParameter",
          "ssm:GetParameters",
          "ssm:GetParametersByPath",
        ]
        Resource = [
          "arn:aws:ssm:${local.region}:${local.account_id}:parameter/copilot/applications/everglow",
          "arn:aws:ssm:${local.region}:${local.account_id}:parameter/copilot/applications/everglow/*",
        ]
      },
      {
        Effect = "Allow"
        Action = [
          "ssm:GetParameter",
          "ssm:GetParameters",
        ]
        Resource = "arn:aws:ssm:${local.region}:${local.account_id}:parameter/copilot/everglow/staging/secrets/DATABASE_URL"
      },
      {
        # The database URL is a SecureString under alias/aws/ssm. Decrypt only
        # that parameter, and only when Parameter Store asks.
        Effect   = "Allow"
        Action   = "kms:Decrypt"
        Resource = data.aws_kms_key.ssm.arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                      = "ssm.${local.region}.amazonaws.com"
            "kms:EncryptionContext:PARAMETER_ARN" = "arn:aws:ssm:${local.region}:${local.account_id}:parameter/copilot/everglow/staging/secrets/DATABASE_URL"
          }
        }
      },
      {
        # Copilot lists the app stack set, then describes the regional
        # instance, to find the ECR repository. Both calls use this role.
        Effect = "Allow"
        Action = [
          "cloudformation:ListStackInstances",
        ]
        Resource = [
          "arn:aws:cloudformation:${local.region}:${local.account_id}:stackset/everglow-infrastructure",
          "arn:aws:cloudformation:${local.region}:${local.account_id}:stackset/everglow-infrastructure:*",
        ]
      },
      {
        Effect   = "Allow"
        Action   = "cloudformation:DescribeStacks"
        Resource = "arn:aws:cloudformation:${local.region}:${local.account_id}:stack/StackSet-everglow-infrastructure-*/*"
      },
      {
        # GetAuthorizationToken does not accept a repository resource.
        Effect   = "Allow"
        Action   = "ecr:GetAuthorizationToken"
        Resource = "*"
      },
      {
        Effect = "Allow"
        Action = [
          "ecr:BatchCheckLayerAvailability",
          "ecr:BatchGetImage",
          "ecr:CompleteLayerUpload",
          "ecr:GetDownloadUrlForLayer",
          "ecr:InitiateLayerUpload",
          "ecr:PutImage",
          "ecr:UploadLayerPart",
        ]
        Resource = "arn:aws:ecr:${local.region}:${local.account_id}:repository/everglow/api"
      },
    ]
  })
}

data "aws_kms_key" "ssm" {
  key_id = "alias/aws/ssm"
}
