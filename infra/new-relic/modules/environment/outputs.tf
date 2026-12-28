# For tests/plan.tftest.hcl.

output "monitors" {
  value = newrelic_synthetics_monitor.uptime
}

output "rules" {
  value = local.rules
}

output "email_triggers" {
  value = flatten([for workflow in values(newrelic_workflow.email) :
    [for email in workflow.destination : join(" ", email.notification_triggers)]
  ])
}
