variable "api_key" {
  description = "A New Relic user key. Pass it as TF_VAR_api_key, so that it is in no file. The state doesn't hold it."
  type        = string
  sensitive   = true
}

variable "account_id" {
  description = "The New Relic account's number. In terraform.tfvars (gitignored); this repository is public."
  type        = number
}

variable "alert_emails" {
  description = "Who gets the alerts, at most 5 addresses on New Relic's free plan. In terraform.tfvars (gitignored)."
  type        = list(string)
}

variable "production_enabled" {
  description = "Creates production's alerts. Turn on once production answers."
  type        = bool
  default     = false
}

variable "production_database_check" {
  description = "Also asks production's database every minute, day and night. See README.md for what it adds and costs."
  type        = bool
  default     = false
}
