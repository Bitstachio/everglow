# For tests/plan.tftest.hcl.

output "monitors" {
  value = newrelic_synthetics_monitor.uptime
}

output "rules" {
  value = local.rules
}
