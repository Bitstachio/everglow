# Alerts on the API's copies and the load balancer in front of them
# (api/docs/alerting.md §6), delivered to the security alerts topic in
# photo-privacy.tf.
#
# moderation-alerts.tf alarms on what the API logs. A copy that is down, or a
# request that never reached one, logs nothing, so these read the metrics AWS
# keeps itself. They are free; only the alarms cost money.
#
# The load balancer, target group and ECS service belong to Copilot's stacks,
# and their names end in random letters. They are found by the tags Copilot
# puts on them, as the Copilot CLI does (whoever plans needs
# tag:GetResources). Like the log rules, the alarms are only planned once the
# service is deployed, and the check below says when they were skipped.

data "aws_resourcegroupstaggingapi_resources" "api_load_balancer" {
  resource_type_filters = ["elasticloadbalancing:loadbalancer"]

  tag_filter {
    key    = "copilot-application"
    values = [var.api_service.application]
  }
  tag_filter {
    key    = "copilot-environment"
    values = [var.api_service.environment]
  }
}

# The service tag also leaves out the empty target group Copilot gives every
# load balancer.
data "aws_resourcegroupstaggingapi_resources" "api_service" {
  for_each = toset(["elasticloadbalancing:targetgroup", "ecs:service"])

  resource_type_filters = [each.key]

  tag_filter {
    key    = "copilot-application"
    values = [var.api_service.application]
  }
  tag_filter {
    key    = "copilot-environment"
    values = [var.api_service.environment]
  }
  tag_filter {
    key    = "copilot-service"
    values = [var.api_service.name]
  }
}

locals {
  api_load_balancer_arns = data.aws_resourcegroupstaggingapi_resources.api_load_balancer.resource_tag_mapping_list[*].resource_arn
  api_target_group_arns  = data.aws_resourcegroupstaggingapi_resources.api_service["elasticloadbalancing:targetgroup"].resource_tag_mapping_list[*].resource_arn
  api_ecs_service_arns   = data.aws_resourcegroupstaggingapi_resources.api_service["ecs:service"].resource_tag_mapping_list[*].resource_arn

  api_service_found = alltrue([
    for arns in [local.api_load_balancer_arns, local.api_target_group_arns, local.api_ecs_service_arns] : length(arns) == 1
  ])

  # CloudWatch names them by the end of the ARN:
  #   …:loadbalancer/app/<name>/<id>      -> app/<name>/<id>
  #   …:targetgroup/<name>/<id>           -> targetgroup/<name>/<id>
  #   …:service/<cluster>/<service name>  -> the two names
  api_load_balancer_dimensions = local.api_service_found ? {
    LoadBalancer = split(":loadbalancer/", local.api_load_balancer_arns[0])[1]
  } : {}
  api_target_group_dimensions = local.api_service_found ? merge(local.api_load_balancer_dimensions, {
    TargetGroup = reverse(split(":", local.api_target_group_arns[0]))[0]
  }) : {}
  api_ecs_service_dimensions = local.api_service_found ? {
    ClusterName = split("/", local.api_ecs_service_arns[0])[1]
    ServiceName = split("/", local.api_ecs_service_arns[0])[2]
  } : {}

  # One entry per row of "The service itself" in alerting.md §6.
  api_service_alarms = {
    # Maximum: not one of the load balancer's nodes sees a healthy copy. With
    # no copy registered at all there is no metric, which counts as down too.
    no_healthy_copy = {
      severity            = "page"
      summary             = "The load balancer has had no healthy copy of the API for 3 minutes. Nobody can use the app."
      namespace           = "AWS/ApplicationELB"
      metric_name         = "HealthyHostCount"
      dimensions          = local.api_target_group_dimensions
      statistic           = "Maximum"
      period              = 60
      evaluation_periods  = 3
      comparison_operator = "LessThanThreshold"
      threshold           = 1
      treat_missing_data  = "breaching"
    }
    # ECS replaces an unhealthy copy within a few minutes. Longer means the
    # new one fails as well, or can't be started.
    unhealthy_copy = {
      severity            = "ticket"
      summary             = "A copy of the API has failed the load balancer's health check for 10 minutes."
      namespace           = "AWS/ApplicationELB"
      metric_name         = "UnHealthyHostCount"
      dimensions          = local.api_target_group_dimensions
      statistic           = "Maximum"
      period              = 60
      evaluation_periods  = 10
      comparison_operator = "GreaterThanOrEqualToThreshold"
      threshold           = 1
      treat_missing_data  = "notBreaching"
    }
    # The load balancer's own errors. The API's own 5xx are in
    # request.unhandled_error, and 503 is left out on purpose: the load
    # balancer gives it to every request for a host that isn't ours, such as
    # a scanner's. A real one means no copy is registered, which
    # no_healthy_copy covers.
    bad_gateway = {
      severity            = "page"
      summary             = "The load balancer answered 502 five or more times in 5 minutes: a copy of the API dropped the connection."
      namespace           = "AWS/ApplicationELB"
      metric_name         = "HTTPCode_ELB_502_Count"
      dimensions          = local.api_load_balancer_dimensions
      statistic           = "Sum"
      period              = 300
      evaluation_periods  = 1
      comparison_operator = "GreaterThanOrEqualToThreshold"
      threshold           = 5
      treat_missing_data  = "notBreaching"
    }
    gateway_timeout = {
      severity            = "page"
      summary             = "The load balancer answered 504 five or more times in 5 minutes: the API took too long to answer."
      namespace           = "AWS/ApplicationELB"
      metric_name         = "HTTPCode_ELB_504_Count"
      dimensions          = local.api_load_balancer_dimensions
      statistic           = "Sum"
      period              = 300
      evaluation_periods  = 1
      comparison_operator = "GreaterThanOrEqualToThreshold"
      threshold           = 5
      treat_missing_data  = "notBreaching"
    }
    cpu_high = {
      severity            = "ticket"
      summary             = "The API has used 80% or more of its CPU for 15 minutes. Requests get slower from here."
      namespace           = "AWS/ECS"
      metric_name         = "CPUUtilization"
      dimensions          = local.api_ecs_service_dimensions
      statistic           = "Average"
      period              = 300
      evaluation_periods  = 3
      comparison_operator = "GreaterThanOrEqualToThreshold"
      threshold           = 80
      treat_missing_data  = "notBreaching"
    }
  }
}

check "api_service_found" {
  assert {
    condition     = local.api_service_found
    error_message = "Expected one load balancer, one target group and one ECS service tagged for ${var.api_service.application}/${var.api_service.environment}/${var.api_service.name}, found ${length(local.api_load_balancer_arns)}, ${length(local.api_target_group_arns)} and ${length(local.api_ecs_service_arns)}, so their alarms were not planned. Deploy the service with Copilot, then apply again. AWS can list a deleted one for a while."
  }
}

# The topic policy in photo-privacy.tf allows exactly these alarms' ARNs.
resource "aws_cloudwatch_metric_alarm" "api_service" {
  for_each = { for key, alarm in local.api_service_alarms : key => alarm if local.api_service_found }

  alarm_name          = "${local.api_log_name_prefix}-${each.value.severity}-${replace(each.key, "_", "-")}"
  alarm_description   = "[${upper(each.value.severity)}] ${each.value.summary} What to do: api/docs/alerting.md, The service itself."
  namespace           = each.value.namespace
  metric_name         = each.value.metric_name
  dimensions          = each.value.dimensions
  statistic           = each.value.statistic
  period              = each.value.period
  evaluation_periods  = each.value.evaluation_periods
  datapoints_to_alarm = each.value.evaluation_periods
  comparison_operator = each.value.comparison_operator
  threshold           = each.value.threshold
  treat_missing_data  = each.value.treat_missing_data
  alarm_actions       = [aws_sns_topic.security_alerts.arn]

  tags = {
    Severity = each.value.severity
  }
}

# --- Production ----------------------------------------------------------------

data "aws_resourcegroupstaggingapi_resources" "production_api_load_balancer" {
  resource_type_filters = ["elasticloadbalancing:loadbalancer"]

  tag_filter {
    key    = "copilot-application"
    values = [var.production_api_service.application]
  }
  tag_filter {
    key    = "copilot-environment"
    values = [var.production_api_service.environment]
  }
}

data "aws_resourcegroupstaggingapi_resources" "production_api_service" {
  for_each = toset(["elasticloadbalancing:targetgroup", "ecs:service"])

  resource_type_filters = [each.key]

  tag_filter {
    key    = "copilot-application"
    values = [var.production_api_service.application]
  }
  tag_filter {
    key    = "copilot-environment"
    values = [var.production_api_service.environment]
  }
  tag_filter {
    key    = "copilot-service"
    values = [var.production_api_service.name]
  }
}

locals {
  production_api_load_balancer_arns = data.aws_resourcegroupstaggingapi_resources.production_api_load_balancer.resource_tag_mapping_list[*].resource_arn
  production_api_target_group_arns  = data.aws_resourcegroupstaggingapi_resources.production_api_service["elasticloadbalancing:targetgroup"].resource_tag_mapping_list[*].resource_arn
  production_api_ecs_service_arns   = data.aws_resourcegroupstaggingapi_resources.production_api_service["ecs:service"].resource_tag_mapping_list[*].resource_arn

  production_api_service_found = alltrue([
    for arns in [local.production_api_load_balancer_arns, local.production_api_target_group_arns, local.production_api_ecs_service_arns] : length(arns) == 1
  ])

  production_api_load_balancer_dimensions = local.production_api_service_found ? {
    LoadBalancer = split(":loadbalancer/", local.production_api_load_balancer_arns[0])[1]
  } : {}
  production_api_target_group_dimensions = local.production_api_service_found ? merge(local.production_api_load_balancer_dimensions, {
    TargetGroup = reverse(split(":", local.production_api_target_group_arns[0]))[0]
  }) : {}
  production_api_ecs_service_dimensions = local.production_api_service_found ? {
    ClusterName = split("/", local.production_api_ecs_service_arns[0])[1]
    ServiceName = split("/", local.production_api_ecs_service_arns[0])[2]
  } : {}

  production_api_service_alarms = {
    no_healthy_copy = merge(local.api_service_alarms.no_healthy_copy, {
      dimensions = local.production_api_target_group_dimensions
    })
    unhealthy_copy = merge(local.api_service_alarms.unhealthy_copy, {
      dimensions = local.production_api_target_group_dimensions
    })
    bad_gateway = merge(local.api_service_alarms.bad_gateway, {
      dimensions = local.production_api_load_balancer_dimensions
    })
    gateway_timeout = merge(local.api_service_alarms.gateway_timeout, {
      dimensions = local.production_api_load_balancer_dimensions
    })
    cpu_high = merge(local.api_service_alarms.cpu_high, {
      dimensions = local.production_api_ecs_service_dimensions
    })
  }
}

check "production_api_service_found" {
  assert {
    condition     = local.production_api_service_found
    error_message = "Expected one load balancer, one target group and one ECS service tagged for ${var.production_api_service.application}/${var.production_api_service.environment}/${var.production_api_service.name}, found ${length(local.production_api_load_balancer_arns)}, ${length(local.production_api_target_group_arns)} and ${length(local.production_api_ecs_service_arns)}, so their alarms were not planned. Deploy the service with Copilot, then apply again. AWS can list a deleted one for a while."
  }
}

resource "aws_cloudwatch_metric_alarm" "production_api_service" {
  for_each = { for key, alarm in local.production_api_service_alarms : key => alarm if local.production_api_service_found }

  alarm_name          = "${local.production_api_log_name_prefix}-${each.value.severity}-${replace(each.key, "_", "-")}"
  alarm_description   = "[${upper(each.value.severity)}] ${each.value.summary} What to do: api/docs/alerting.md, The service itself."
  namespace           = each.value.namespace
  metric_name         = each.value.metric_name
  dimensions          = each.value.dimensions
  statistic           = each.value.statistic
  period              = each.value.period
  evaluation_periods  = each.value.evaluation_periods
  datapoints_to_alarm = each.value.evaluation_periods
  comparison_operator = each.value.comparison_operator
  threshold           = each.value.threshold
  treat_missing_data  = each.value.treat_missing_data
  alarm_actions       = [aws_sns_topic.security_alerts.arn]

  tags = {
    Severity = each.value.severity
  }
}
