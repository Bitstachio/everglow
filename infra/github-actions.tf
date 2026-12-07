# GitHub Actions identity for deploying the API to staging.
#
# A job that sets `environment: api-staging` gets an OIDC token whose subject
# is `repo:Bitstachio/everglow:environment:api-staging` (not the branch ref).
# This provider is how IAM checks that token. One provider per account; a
# later production role reuses it.
#
# The role does not hold deploy permissions. It may only assume Copilot's
# everglow-staging-EnvManagerRole, which already can deploy the staging
# service and which Copilot rewrites. Copying that policy here would drift
# on the next `copilot env deploy`.
#
# The deploy job assumes this role with the token, then assumes the Copilot
# role. Both assumes skip session tags. EnvManagerRole's trust (owned by
# Copilot) allows sts:AssumeRole and not sts:TagSession, and this role's
# trust matches that so the two steps behave the same way.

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
    ]
  })
}
