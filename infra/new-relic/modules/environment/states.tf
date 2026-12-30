# Rules for something that is wrong now: an email when it starts and one when it
# is over. Rules for things that happened are in events.tf.
#
# What each alert means in full is in api/docs/alerting.md.
# api/src/common/logging/alert-rules.spec.ts checks that every event that must
# alert has a rule in one of the two files.
#
#   name    the email's subject, after [Staging] or [Production]
#   what    what happened
#   means   what it means for people
#   first   the first step; urgent = true says "now", otherwise "today"
#   guide   the section of alerting.md, §3 when left out
#   where   the log lines it is about

locals {
  monitors = merge(
    { server = "/api/v2" },
    var.check_database ? { database = "/api/v2/health/database" } : {},
  )

  # ---------------------------------------------------------------- jobs
  # `every` picks when a job counts as failing or stopped (local.job_timing).
  # A job with a `flag` is off until render/*.yaml sets it, and is watched only
  # where var.optional_jobs names it.
  all_jobs = {
    "notification.send"               = { every = "minute", title = "Sending notifications", means = "Phones get no notifications." }
    "notification.receipts"           = { every = "quarter", title = "The check of sent notifications", means = "Phones that removed the app are still written to." }
    "event.gallery_open_notify"       = { every = "quarter", title = "The gallery is open notice", means = "Guests are not told that the photos are ready." }
    "event.gallery_closing_reminder"  = { every = "quarter", title = "The gallery closes soon reminder", means = "People are not warned before their photos are removed." }
    "event.new_photos_notify"         = { every = "quarter", title = "The new photos message", means = "People are not told that others added photos." }
    "photo.pending_cleanup"           = { every = "hour", title = "The clean-up of unfinished uploads", means = "Uploads that never finished keep using up the space of an event." }
    "report.stale_check"              = { every = "hour", urgent = true, title = "The check of waiting reports", means = "Nobody is warned about waiting reports, including the 48-hour deadline for intimate images." }
    "notification.retention"          = { every = "day", title = "The clean-up of old notifications", means = "Old notifications are kept for longer than planned." }
    "request_key.retention"           = { every = "day", title = "The clean-up of request keys", means = "Nothing for people. The table keeps growing." }
    "totals.daily"                    = { every = "day", title = "The daily totals", means = "The dashboard has no numbers for that day." }
    "user.account.deletion_reconcile" = { every = "hour", urgent = true, flag = "ACCOUNT_DELETION_RECONCILER_ENABLED", title = "The repair of unfinished account deletions", means = "Accounts that were half deleted stay that way." }
    "event.gallery_close"             = { every = "hour", flag = "GALLERY_CLOSE_ENABLED", title = "The closing of galleries", means = "Photos of closed galleries are not removed." }
    "photo.hash_backfill"             = { every = "hour", flag = "PHOTO_HASH_BACKFILL_ENABLED", title = "The check of older photos", means = "Some photos are not compared with removed intimate images." }
    "report.evidence_job"             = { every = "day", flag = "MODERATION_EVIDENCE_JOB_ENABLED", title = "The evidence job", means = "Failed copies of reported photos are not retried, and old reports are kept too long." }
    "storage.orphan_reconcile"        = { every = "day", flag = "PHOTO_ORPHAN_RECONCILER_ENABLED", title = "The clean-up of left-over photo files", means = "Files of deleted photos stay stored." }
  }
  jobs = { for key, job in local.all_jobs : key => job if !can(job.flag) || contains(var.optional_jobs, key) }

  # Failing: twice in a row, so one hiccup sends nothing. `fail_window` holds
  # exactly two runs. The minute job retries every minute, so it gets 10.
  job_timing = {
    minute  = { fails = 10, fail_window = 900, stop_window = 1200, slide = 60, failing = "10 runs failed within 15 minutes.", stopped = "It has not run for 20 minutes." }
    quarter = { fails = 2, fail_window = 1200, stop_window = 2700, slide = 60, failing = "The last two runs failed. It runs every 15 minutes.", stopped = "It runs every 15 minutes and has not run for 45." }
    hour    = { fails = 2, fail_window = 5400, stop_window = 7200, slide = 300, failing = "The last two runs failed. It runs every hour.", stopped = "It runs every hour and has not run for two." }
  }
  first_failing = "Check that the database answers (Neon), then read err in the log lines."
  first_stopped = "Open the service in Render and check that it runs and that the job is still switched on."

  job_states = merge([for key, job in local.jobs : {
    "${key}.failing" = {
      name      = "${job.title} is failing"
      what      = local.job_timing[job.every].failing
      means     = job.means
      first     = local.first_failing
      urgent    = try(job.urgent, false)
      guide     = "scheduler-heartbeats"
      where     = "event = '${key}.run_failed'"
      threshold = local.job_timing[job.every].fails
      window    = local.job_timing[job.every].fail_window
      slide     = local.job_timing[job.every].slide
      page      = key
      lines     = "FROM Log SELECT * WHERE env = '${var.environment}' AND event IN ('${key}.run_failed', '${key}.run_completed')"
    }
    "${key}.stopped" = {
      name     = "${job.title} has stopped"
      what     = local.job_timing[job.every].stopped
      means    = job.means
      first    = local.first_stopped
      urgent   = try(job.urgent, false)
      guide    = "scheduler-heartbeats"
      where    = "event IN ('${key}.run_failed', '${key}.run_completed')"
      operator = "below"
      window   = local.job_timing[job.every].stop_window
      slide    = local.job_timing[job.every].slide
      page     = key
    }
  } if job.every != "day"]...)

  # A day is longer than New Relic can count over, so one rule does both: a
  # failure, or no line for 30 hours.
  job_events = { for key, job in local.jobs : key => {
    name           = "${job.title} failed or did not run"
    what           = "It runs once a day. The last run failed, or there was none for 30 hours."
    means          = job.means
    first          = "Read the log lines. A run_failed line has the reason in err. No line at all: check in Render that the service runs."
    urgent         = try(job.urgent, false)
    guide          = "scheduler-heartbeats"
    where          = "event IN ('${key}.run_failed', '${key}.run_completed')"
    value          = "filter(count(*), WHERE event = '${key}.run_failed')"
    silent_after   = 108000
    silence_alerts = true
  } if job.every == "day" }

  # -------------------------------------------------------------- states
  states = merge(local.job_states, {
    for path, address in local.monitors : "${path}.down" => {
      name     = path == "server" ? "The API does not answer" : "The database does not answer"
      what     = "Two checks in a row from outside failed. They run every minute."
      means    = "The app does not work for anyone."
      first    = path == "server" ? "Open the service in Render: its events say why it stopped." : "Check the status page and the console of Neon. If the API does not answer either, start with Render."
      urgent   = true
      guide    = path == "server" ? "the-service-itself" : "the-database-asked-from-outside"
      query    = "SELECT filter(count(*), WHERE result = 'FAILED') FROM SyntheticCheck WHERE monitorName = 'Everglow ${var.environment}: ${path}'"
      lines    = "FROM SyntheticCheck SELECT * WHERE monitorName = 'Everglow ${var.environment}: ${path}'"
      window   = 60
      slide    = null
      duration = 120
      occurs   = "all"
      method   = "event_timer"
      # A minute without a check counts like the one before.
      fill = "last_value"
    }
    }, {
    "logs.silent" = {
      name           = "The API logs nothing"
      what           = "No log line for 20 minutes. There is one every minute when all is well."
      means          = "The API is down, or its logs do not arrive. Then none of the other alerts work."
      first          = "Check that the API answers. If it does, look at the log stream in Render."
      urgent         = true
      guide          = "the-service-itself"
      where          = "event IS NOT NULL"
      value          = "count(*)"
      operator       = "below"
      silent_after   = 1200
      silence_alerts = true
    }
    "requests.failing" = {
      name      = "Many requests fail"
      what      = "5 or more requests failed within 5 minutes, through a fault of ours."
      means     = "Parts of the app do not work for some people."
      first     = "Read err in the log lines. If most are about the database, check Neon."
      urgent    = true
      where     = "event = 'request.unhandled_error'"
      threshold = 5
    }
    # For quiet hours. The 3 keeps one or two failures from ringing alone:
    # 3 of 3, 4 of 5, 5 of 7 and 10 of 17 ring, 2 of 2 and 3 of 4 don't.
    "requests.most_failing" = {
      name      = "Most requests fail"
      what      = "At least half of the requests in 10 minutes failed, and at least 3."
      means     = "The app does not work for the people who use it now."
      first     = "Read the log lines around the failed requests. If most are about the database, check Neon."
      urgent    = true
      where     = "res.statusCode >= 500"
      value     = "filter(count(*), WHERE res.statusCode >= 500) / (filter(count(*), WHERE res.statusCode IS NOT NULL) + 3)"
      threshold = 0.5
      window    = 600
    }
    "uploads.failing" = {
      name      = "Photos cannot be uploaded"
      what      = "Preparing an upload failed 3 times or more within 5 minutes."
      means     = "Nobody can add photos."
      first     = "Check the access key and the bucket on AWS that the API uses."
      urgent    = true
      where     = "event = 'photo.upload_slots.presign_failed'"
      threshold = 3
    }
    "uploads.slots_not_released" = {
      name      = "Failed uploads keep their space"
      what      = "Giving back the space of failed uploads did not work, 3 times or more within an hour."
      means     = "An event can seem full before it is."
      first     = "Read err in the log lines, and check that the clean-up of unfinished uploads runs."
      where     = "event IN ('photo.upload_slots.presign_failed', 'photo.upload_slots.rejected') AND level = 50"
      threshold = 3
      window    = 3600
    }
    "uploads.conflicts" = {
      name      = "Uploads wait too long for their turn"
      what      = "5 or more uploads were refused within 10 minutes because others were in front."
      means     = "Some photos need a second try."
      first     = "Look at how many events are in the log lines. Many: check the database. One: too many people upload there at once."
      where     = "event = 'photo.storage.reservation_conflict'"
      threshold = 5
      window    = 600
    }
    "rate_limit.many" = {
      name      = "Many requests are refused by the rate limits"
      what      = "The limits refused more than 20 requests within 10 minutes."
      means     = "Someone sends far too many requests, or the limits are too low."
      first     = "Look at route and keyedBy in the log lines."
      where     = "event = 'rate_limit.exceeded'"
      threshold = 21
      window    = 600
    }
    "rate_limit.sensitive" = {
      name      = "Several people hit the limit on sensitive requests"
      what      = "3 or more accounts within 10 minutes."
      means     = "Someone may be guessing invitations, or the app repeats a request."
      first     = "Look at route in the log lines."
      where     = "event = 'rate_limit.exceeded' AND tier = 'sensitive'"
      value     = "filter(uniqueCount(userId), WHERE event = 'rate_limit.exceeded' AND tier = 'sensitive')"
      threshold = 3
      window    = 600
    }
    "notifications.given_up" = {
      name      = "Notifications do not reach Expo"
      what      = "5 or more notifications were given up within an hour, each after about 2 hours of trying."
      means     = "Those notifications never arrive."
      first     = "Look at reason in the log lines, and check the status page of Expo."
      where     = "event = 'notification.given_up'"
      threshold = 5
      window    = 3600
    }
    "cleanup.items_failing" = {
      name      = "The clean-up of unfinished uploads leaves some behind"
      what      = "The last two runs could not finish every upload. It runs every hour."
      means     = "Those uploads keep using up the space of their event."
      first     = "Read the photo.pending_cleanup lines of the same hours, which have the reason in err."
      where     = "event = 'photo.pending_cleanup.run_completed' AND (failed > 0 OR `expired.failed` > 0)"
      threshold = 2
      window    = 5400
      slide     = 300
    }
    "gallery_close.items_failing" = {
      name      = "Some galleries cannot be closed"
      what      = "It failed twice or more within an hour and a half."
      means     = "Their photos stay stored. Members do not see them any more."
      first     = "Read err in the log lines."
      where     = "event = 'event.gallery_close.failed'"
      threshold = 2
      window    = 5400
      slide     = 300
    }
  })
}
