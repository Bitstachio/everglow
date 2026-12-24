variable "alert_emails" {
  description = "Addresses security alerts are emailed to. Set them in terraform.tfvars (gitignored); this repository is public."
  type        = set(string)
}

variable "allow_human_photo_reads" {
  description = "Lifts the bucket policy's block on reading photos, for debugging dev only. Photos encrypted with the KMS key stay unreadable to people even then, since only the API may decrypt them. Flipping it is itself alerted."
  type        = bool
  default     = false
}

variable "api_log_group_name" {
  description = "CloudWatch log group Copilot creates for the API service (/copilot/<app>-<env>-<svc>). Saved queries and the dashboard (api-logs.tf) and the metric-filter alarms (moderation-alerts.tf) read it. Terraform does not create the group; deploy the service first. Alarms are planned only once the group exists."
  type        = string
  default     = "/copilot/everglow-staging-api"
}

variable "api_service" {
  description = "The API service in Copilot whose load balancer, target group and ECS service are alerted on (api-service-alerts.tf). It must be the one that writes api_log_group_name."
  type = object({
    application = string
    environment = string
    name        = string
  })
  default = {
    application = "everglow"
    environment = "staging"
    name        = "api"
  }

  validation {
    condition     = var.api_log_group_name == "/copilot/${var.api_service.application}-${var.api_service.environment}-${var.api_service.name}"
    error_message = "api_service and api_log_group_name name different services. Set both."
  }
}

# Keep in step with the *_ENABLED variables for that environment in
# api/copilot/api/manifest.yml: a heartbeat alarm on a job that is off fires
# for ever, and a job that is on without one can stop unnoticed.
variable "api_jobs_enabled" {
  description = "Which of the API's optional scheduled jobs run in the environment whose logs are alerted on. Each one that is on gets a heartbeat alarm and an alarm if the API boots with it off. Jobs without a flag always run and are always watched."
  type = object({
    account_deletion_reconciler = optional(bool, false) # ACCOUNT_DELETION_RECONCILER_ENABLED
    photo_pending_cleanup       = optional(bool, true)  # PHOTO_PENDING_CLEANUP_ENABLED (on unless "false")
    photo_orphan_reconciler     = optional(bool, false) # PHOTO_ORPHAN_RECONCILER_ENABLED
    gallery_close               = optional(bool, false) # GALLERY_CLOSE_ENABLED
    moderation_evidence_job     = optional(bool, false) # MODERATION_EVIDENCE_JOB_ENABLED
    photo_hash_backfill         = optional(bool, false) # PHOTO_HASH_BACKFILL_ENABLED
    notification_sender         = optional(bool, true)  # NOTIFICATIONS_SENDER_ENABLED (on unless "false")
  })
  default = {}
}

variable "production_api_log_group_name" {
  description = "CloudWatch log group Copilot creates for the production API. Production log queries and alarms read it. Terraform does not create the group; deploy the service first."
  type        = string
  default     = "/copilot/everglow-production-api"
}

variable "production_api_service" {
  description = "The production API service whose load balancer, target group and ECS service are alerted on."
  type = object({
    application = string
    environment = string
    name        = string
  })
  default = {
    application = "everglow"
    environment = "production"
    name        = "api"
  }

  validation {
    condition     = var.production_api_log_group_name == "/copilot/${var.production_api_service.application}-${var.production_api_service.environment}-${var.production_api_service.name}"
    error_message = "production_api_service and production_api_log_group_name name different services. Set both."
  }
}

variable "production_photos_enabled" {
  description = "Create production photo storage. Turn this on once the production Copilot task role exists, and leave it on. Turning it off would plan to destroy the bucket and the key that opens the photos."
  type        = bool
  default     = false
}

variable "production_api_jobs_enabled" {
  description = "Which of the production API's optional scheduled jobs run. Keep in step with the production *_ENABLED variables in api/copilot/api/manifest.yml."
  type = object({
    account_deletion_reconciler = optional(bool, false)
    photo_pending_cleanup       = optional(bool, true)
    photo_orphan_reconciler     = optional(bool, false)
    gallery_close               = optional(bool, false)
    moderation_evidence_job     = optional(bool, false)
    photo_hash_backfill         = optional(bool, false)
    notification_sender         = optional(bool, true)
  })
  default = {}
}
