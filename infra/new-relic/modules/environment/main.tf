# Turns the rules in states.tf and events.tf into New Relic resources for one
# environment.

terraform {
  required_providers {
    newrelic = {
      source = "newrelic/newrelic"
    }
  }
}

locals {
  # One line in one minute is enough, and the log lines come rarely, so each
  # minute is judged a minute after its last line. Until `silent_after` seconds
  # have passed without one, more lines send no new email. Not 3600: an hourly
  # job's lines would then arrive just before or just after it.
  once = {
    window = 60, slide = null, duration = 60, occurs = "all", threshold = 1, operator = "above_or_equals"
    method = "event_timer", fill = "none", silent_after = 5400, silence_alerts = false
  }
  # Counted over a window that moves along. The API logs something every
  # minute, so there is always a line that moves it. The first count over the
  # threshold opens the alert, and a whole window without one closes it.
  #
  # New Relic's limits, checked in tests/plan.tftest.hcl: `window` at most 2
  # hours, `slide` divides it (300 for 1.5 or 2 hours), `duration` a multiple
  # of `window`.
  counted = {
    window = 300, slide = 60, duration = null, occurs = "at_least_once", threshold = 1, operator = "above_or_equals"
    method = "event_flow", fill = "none", silent_after = null, silence_alerts = false
  }

  # Both kinds with the same fields, ready for the resources below.
  rules = merge(
    { for key, rule in local.states : key => merge(local.counted, { page = key, urgent = false, guide = "3-events-to-alert-on" }, rule, {
      policy                                                             = "states"
      query                                                              = try(rule.query, "SELECT ${try(rule.value, "filter(count(*), WHERE ${rule.where})")} FROM Log WHERE env = '${var.environment}'")
    }) },
    { for key, rule in local.events : key => merge(local.once, { page = key, urgent = false, guide = "3-events-to-alert-on" }, rule, {
      policy                                                          = "events"
      query                                                           = "SELECT ${try(rule.value, "count(*)")} FROM Log WHERE env = '${var.environment}' AND (${rule.where})${try(" FACET ${rule.facet}", "")}"
    }) },
  )

  # The log lines behind each rule, one dashboard page each: New Relic
  # documents no link to a log search, but every page has one.
  pages = { for policy in ["states", "events"] : policy => {
    for key, rule in local.rules : rule.page => {
      name  = rule.page
      lines = try(rule.lines, "FROM Log SELECT * WHERE env = '${var.environment}' AND (${rule.where})")
    }... if rule.policy == policy
  } }
}

resource "newrelic_one_dashboard" "lines" {
  for_each    = local.pages
  name        = "Everglow ${var.environment}: lines behind the alerts (${each.key})"
  permissions = "public_read_only"

  dynamic "page" {
    for_each = each.value
    content {
      name = page.key

      widget_log_table {
        title  = page.key
        row    = 1
        column = 1
        width  = 12
        height = 9
        nrql_query {
          query = "${page.value[0].lines} SINCE 1 day ago"
        }
      }
    }
  }
}

# "states" can be over again, and then send a second email. "events" have
# happened: a report isn't fine again because an hour has passed.
resource "newrelic_alert_policy" "this" {
  for_each            = local.pages
  name                = "Everglow ${var.environment}: ${each.key}"
  incident_preference = "PER_CONDITION_AND_TARGET"
}

resource "newrelic_nrql_alert_condition" "this" {
  for_each  = local.rules
  policy_id = newrelic_alert_policy.this[each.value.policy].id
  name      = each.value.name

  # Becomes the email's text (the channels below). Plain text without
  # quotes, & or <: New Relic may print those as codes.
  description = join("\n\n", [
    each.value.what,
    "What it means: ${each.value.means}",
    "First step (${each.value.urgent ? "now" : "today"}): ${each.value.first}",
    "Logs: https://one.newrelic.com/redirect/entity/${newrelic_one_dashboard.lines[each.value.policy].page[index(keys(local.pages[each.value.policy]), each.value.page)].guid}",
    "Guide: https://github.com/Bitstachio/everglow/blob/main/api/docs/alerting.md#${each.value.guide}",
  ])

  nrql {
    query = each.value.query
  }

  critical {
    operator              = each.value.operator
    threshold             = each.value.threshold
    threshold_duration    = coalesce(each.value.duration, each.value.window)
    threshold_occurrences = each.value.occurs
  }

  aggregation_window = each.value.window
  slide_by           = each.value.slide
  aggregation_method = each.value.method
  aggregation_delay  = each.value.method == "event_flow" ? 120 : null
  aggregation_timer  = each.value.method == "event_timer" ? 60 : null
  fill_option        = each.value.fill

  expiration_duration            = each.value.silent_after
  open_violation_on_expiration   = each.value.silence_alerts
  close_violations_on_expiration = each.value.silent_after != null && !each.value.silence_alerts
  violation_time_limit_seconds   = 2592000
}

locals {
  name  = "{{accumulations.conditionName.[0]}}"
  text  = "{{accumulations.conditionDescription.[0]}}"
  since = "{{#timezone createdAt 'America/Toronto'}}{{/timezone}}"
  until = "{{#timezone closedAt 'America/Toronto'}}{{/timezone}}"

  emails = {
    states       = { policy = "states", on = "ACTIVATED", subject = local.name, body = "Since ${local.since}.\n\n${local.text}" }
    states_fixed = { policy = "states", on = "CLOSED", subject = "Fine again: ${local.name}", body = "From ${local.since} to ${local.until}. This was the alert:\n\n${local.text}" }
    events       = { policy = "events", on = "ACTIVATED", subject = local.name, body = "At ${local.since}.\n\n${local.text}" }
  }
}

resource "newrelic_notification_channel" "email" {
  for_each       = local.emails
  name           = "Everglow ${var.environment}: ${each.key}"
  type           = "EMAIL"
  product        = "IINT"
  destination_id = var.destination_id

  property {
    key   = "subject"
    value = "[${title(var.environment)}] ${each.value.subject}"
  }
  property {
    key   = "customDetailsEmail"
    value = each.value.body
  }
}

resource "newrelic_workflow" "email" {
  for_each              = newrelic_alert_policy.this
  name                  = each.value.name
  muting_rules_handling = "DONT_NOTIFY_FULLY_MUTED_ISSUES"

  issues_filter {
    name = "policy"
    type = "FILTER"
    predicate {
      attribute = "labels.policyIds"
      operator  = "EXACTLY_MATCHES"
      values    = [each.value.id]
    }
  }

  dynamic "destination" {
    for_each = { for key, email in local.emails : key => email if email.policy == each.key }
    content {
      channel_id            = newrelic_notification_channel.email[destination.key].id
      notification_triggers = [destination.value.on]
    }
  }
}

# From outside, so it also notices when the API can't be reached at all.
resource "newrelic_synthetics_monitor" "uptime" {
  for_each         = local.monitors
  name             = "Everglow ${var.environment}: ${each.key}"
  type             = "SIMPLE"
  status           = "ENABLED"
  period           = "EVERY_MINUTE"
  uri              = "${var.api_url}${each.value}"
  locations_public = ["US_EAST_1"]
  verify_ssl       = true
}
