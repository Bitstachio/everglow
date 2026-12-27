# Photo storage, one modules/photo-storage per environment: the bucket and its
# privacy rules, the photos KMS key, the image processor and its queue, and
# the alert on reads by people (docs/photos-architecture.md,
# docs/photo-privacy.md).
#
# What every bucket shares lives in photo-privacy.tf: the trail that records
# reads, the alert topic, and the alert on changes to the controls. A new
# instance has to be added there too (local.photo_storage).
#
# Before plan/apply, build the zip the image processor deploys:
#   cd functions/image-processor && pnpm build

locals {
  image_processor_zip = "${path.module}/../functions/image-processor/dist/function.zip"
}

# --- Dev: the shared bucket every developer's database uses ------------------

module "photos_dev" {
  source = "./modules/photo-storage"

  environment             = "dev"
  api_users               = [{ arn = aws_iam_user.api.arn, name = aws_iam_user.api.name, unique_id = aws_iam_user.api.unique_id }]
  allow_human_photo_reads = var.allow_human_photo_reads
  image_processor_zip     = local.image_processor_zip
  alert_topic_arn         = aws_sns_topic.security_alerts.arn
}

# The identity the dev API runs as. Its access key is deliberately NOT managed
# here: Terraform state would store the secret in plaintext. It was created
# with `aws iam create-access-key` and lives only in api/.env.
resource "aws_iam_user" "api" {
  name = "everglow-api-dev"
}

resource "aws_iam_user_policy" "api_s3" {
  name = "everglow-api-s3"
  user = aws_iam_user.api.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Exactly what S3Service calls — nothing else.
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
        Resource = "${module.photos_dev.bucket_arn}/*"
      },
      {
        # Load-bearing: without ListBucket, HeadObject on a missing key
        # returns 403 instead of 404 and the photo confirm flow breaks.
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = module.photos_dev.bucket_arn
      },
    ]
  })
}

# --- The hosted API's identities, one IAM user per environment ---------------
#
# Render's Hobby plan can't give a service an AWS role, so the API there signs
# in with an access key (docs/photo-privacy.md). Each user reaches only its own
# environment's bucket, so a leaked staging key can't open production photos.
# As for dev, the keys are not managed here: create them by hand after the
# apply and store them only in Render.
resource "aws_iam_user" "hosted_api" {
  for_each = toset(["staging", "production"])
  name     = "everglow-api-${each.key}"

  # IAM keeps an access key's description as a tag on the user. The keys are
  # made by hand, so what is written there stays.
  lifecycle {
    ignore_changes = [tags, tags_all]
  }
}

# The same rights as the dev user above, on the environment's own bucket.
resource "aws_iam_user_policy" "hosted_api_s3" {
  for_each = {
    staging    = module.photos_staging.bucket_arn
    production = module.photos_production.bucket_arn
  }

  name = "everglow-api-s3"
  user = aws_iam_user.hosted_api[each.key].name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
        Resource = "${each.value}/*"
      },
      {
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = each.value
      },
    ]
  })
}

# --- Staging: its own bucket, read by the staging API only --------------------
#
# The staging API is moving from Copilot (api/copilot) to Render, so the bucket
# trusts both for now: the IAM user above, and the ECS task role Copilot runs
# it as. The addon in api/copilot/api/addons/ gives that role its S3 rights.
# Copilot names it <app>-<env>-<svc>-TaskRole-<random>, so it is looked up here.
# Remove the lookup and api_roles before deleting the Copilot service: without
# the role, every plan stops here.
data "aws_iam_roles" "staging_api_task" {
  name_regex = "^everglow-staging-api-TaskRole-"

  lifecycle {
    postcondition {
      condition     = length(self.names) == 1
      error_message = "Expected exactly one everglow-staging-api-TaskRole-* role. Deploy the Copilot api service to staging first (copilot svc deploy --name api --env staging)."
    }
  }
}

data "aws_iam_role" "staging_api_task" {
  name = one(data.aws_iam_roles.staging_api_task.names)
}

module "photos_staging" {
  source = "./modules/photo-storage"

  environment = "staging"
  api_users = [{
    arn       = aws_iam_user.hosted_api["staging"].arn
    name      = aws_iam_user.hosted_api["staging"].name
    unique_id = aws_iam_user.hosted_api["staging"].unique_id
  }]
  api_roles = [{
    arn       = data.aws_iam_role.staging_api_task.arn
    name      = data.aws_iam_role.staging_api_task.name
    unique_id = data.aws_iam_role.staging_api_task.unique_id
  }]
  image_processor_zip = local.image_processor_zip
  alert_topic_arn     = aws_sns_topic.security_alerts.arn

  # Staging holds test data only. Its database keeps the photo rows, so a
  # photo older than this shows as missing in the app.
  expire_objects_after_days = 30
}

# --- Production: its own bucket, kept until the API deletes the objects ------
#
# Read only by the production API's IAM user. Objects are not expired; the
# database is the record.
module "photos_production" {
  source = "./modules/photo-storage"

  environment = "production"
  api_users = [{
    arn       = aws_iam_user.hosted_api["production"].arn
    name      = aws_iam_user.hosted_api["production"].name
    unique_id = aws_iam_user.hosted_api["production"].unique_id
  }]
  image_processor_zip = local.image_processor_zip
  alert_topic_arn     = aws_sns_topic.security_alerts.arn
}
