output "dev_photos_bucket_name" {
  description = "The dev photos bucket (AWS_S3_BUCKET in api/.env)."
  value       = module.photos_dev.bucket_name
}

output "dev_photos_bucket_arn" {
  description = "ARN of the dev photos bucket."
  value       = module.photos_dev.bucket_arn
}

output "staging_photos_bucket_name" {
  description = "The staging photos bucket (AWS_S3_BUCKET for staging in api/copilot/api/manifest.yml)."
  value       = module.photos_staging.bucket_name
}

output "staging_photos_bucket_arn" {
  description = "ARN of the staging photos bucket. The Copilot addon in api/copilot/api/addons/ grants the staging task role access to it."
  value       = module.photos_staging.bucket_arn
}

output "production_photos_bucket_name" {
  description = "The production photos bucket, once the production task role exists (AWS_S3_BUCKET for production in api/copilot/api/manifest.yml)."
  value       = try(module.photos_production[0].bucket_name, null)
}

output "production_photos_bucket_arn" {
  description = "ARN of the production photos bucket, once it exists. The Copilot addon grants the production task role access to it."
  value       = try(module.photos_production[0].bucket_arn, null)
}

output "github_actions_api_staging_role_arn" {
  description = "Role the api-staging GitHub Environment assumes (AWS_ROLE_ARN). Copilot then assumes the staging env manager role itself."
  value       = aws_iam_role.github_actions_api_staging.arn
}

output "staging_env_manager_role_arn" {
  description = "Copilot's everglow-staging-EnvManagerRole. The deploy job does not assume this; Copilot does, from github_actions_api_staging_role_arn."
  value       = data.aws_iam_role.staging_env_manager.arn
}

output "github_actions_api_production_role_arn" {
  description = "Role the api-production GitHub Environment assumes (AWS_ROLE_ARN), once the production Copilot environment exists. Copilot then assumes the production env manager role itself."
  value       = try(aws_iam_role.github_actions_api_production[0].arn, null)
}

output "production_env_manager_role_arn" {
  description = "Copilot's everglow-production-EnvManagerRole, once the production environment exists. The deploy job does not assume this; Copilot does."
  value       = try(data.aws_iam_role.production_env_manager[0].arn, null)
}
