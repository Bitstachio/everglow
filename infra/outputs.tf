output "dev_photos_bucket_name" {
  description = "The dev photos bucket (AWS_S3_BUCKET in api/.env)."
  value       = module.photos_dev.bucket_name
}

output "dev_photos_bucket_arn" {
  description = "ARN of the dev photos bucket."
  value       = module.photos_dev.bucket_arn
}

output "staging_photos_bucket_name" {
  description = "The staging photos bucket (AWS_S3_BUCKET for staging in api/render/staging.yaml)."
  value       = module.photos_staging.bucket_name
}

output "staging_photos_bucket_arn" {
  description = "ARN of the staging photos bucket. Only the staging API's IAM user has access to it."
  value       = module.photos_staging.bucket_arn
}

output "production_photos_bucket_name" {
  description = "The production photos bucket (AWS_S3_BUCKET for the production API)."
  value       = module.photos_production.bucket_name
}

output "production_photos_bucket_arn" {
  description = "ARN of the production photos bucket. Only the production API's IAM user has access to it."
  value       = module.photos_production.bucket_arn
}
