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
# Before that assume, Copilot reads its application parameters with the
# current credentials, and the workflow reads the staging database URL to
# migrate. Those reads are the only other permissions. The OIDC assume skips
# session tags: this trust allows AssumeRoleWithWebIdentity only.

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
    ]
  })
}

data "aws_kms_key" "ssm" {
  key_id = "alias/aws/ssm"
}
