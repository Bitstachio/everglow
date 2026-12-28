variable "account_id" {
  type = number
}

variable "environment" {
  description = "As the API logs it in `env`: staging or production."
  type        = string
}

variable "api_url" {
  type = string
}

variable "optional_jobs" {
  description = "Jobs with a `flag` in states.tf that this environment runs."
  type        = list(string)
}

variable "check_database" {
  description = "Ask the API every minute whether its database answers. Keeps the database awake."
  type        = bool
}

variable "destination_id" {
  type = string
}
