# Rules for things that happened. The fields are explained in states.tf.
#
# One email at once, and the next only after a quiet time (`silent_after`):
# 90 minutes, longer than the hour in which an hourly job says the same again,
# and 30 minutes where each line is about something new, so the next hour's
# line has its own email. Rules on a report look at each report by itself, so
# every report has one.

locals {
  urgent_report = "reason IN ('CHILD_SAFETY', 'NON_CONSENSUAL_INTIMATE_IMAGE')"

  # One page for the notification rules: a dashboard holds 25, and these lines
  # explain each other. 40 is a warning, 50 an error.
  notification_lines = "FROM Log SELECT * WHERE env = '${var.environment}' AND event LIKE 'notification.%' AND level >= 40"

  events = merge(local.job_events, {
    "report.urgent" = {
      name   = "A severe report needs you"
      what   = "Report {{tags.reportId}} came in or moved to the platform. Reason: {{tags.reason}}."
      means  = "It may be about a child at risk or an intimate image. For an intimate image, the law gives 48 hours."
      first  = "Open the report in the dashboard and follow its section in the moderation runbook."
      urgent = true
      where  = "event = 'report.escalated' AND (severity = 'page' OR ${local.urgent_report})"
      facet  = "reportId, reason"
    }
    "report.due_soon" = {
      name   = "An intimate image report is due in 12 hours"
      what   = "Report {{tags.reportId}} has been open for 36 hours."
      means  = "The law gives 48 hours to remove the image."
      first  = "Open the report in the dashboard and decide."
      urgent = true
      where  = "event = 'report.removal_due_soon'"
      facet  = "reportId"
    }
    "report.overdue" = {
      name   = "An intimate image report is past its deadline"
      what   = "Report {{tags.reportId}} has been open for more than 48 hours."
      means  = "The deadline of the law has passed."
      first  = "Remove the image at once, then write down why it was late."
      urgent = true
      where  = "event = 'report.removal_overdue'"
      facet  = "reportId"
    }
    "report.escalated" = {
      name  = "A report needs you"
      what  = "Report {{tags.reportId}} came in or moved to the platform. Reason: {{tags.reason}}."
      means = "The organizers cannot or did not decide on it."
      first = "Open the report in the dashboard."
      where = "event = 'report.escalated' AND NOT (${local.urgent_report})"
      facet = "reportId, reason"
    }
    "report.stale" = {
      name  = "Reports wait for more than a day"
      what  = "The log line has their ids in reportIds."
      means = "People who reported something have no answer yet."
      first = "Open the waiting reports in the dashboard."
      where = "event = 'report.stale'"
      # Each report has one line, and later a weekly reminder.
      silent_after = 1800
    }
    "evidence.viewed_urgent" = {
      name   = "Someone opened the evidence of a child safety report"
      what   = "Report {{tags.reportId}}. The log line says which moderator."
      means  = "This is right only for someone who works on that report."
      first  = "Check that the moderator had a reason. If nobody can say why, take the role away first."
      urgent = true
      where  = "event = 'report.evidence.viewed' AND (severity = 'page' OR reason = 'CHILD_SAFETY')"
      facet  = "reportId"
    }
    "evidence.viewed" = {
      name  = "Someone opened the evidence of a report"
      what  = "Report {{tags.reportId}}. The log line says which moderator."
      means = "This is right only for someone who works on that report."
      first = "Check that the moderator had a reason."
      where = "event = 'report.evidence.viewed' AND reason != 'CHILD_SAFETY'"
      facet = "reportId"
    }
    "evidence.copy_failed" = {
      name  = "The evidence of a report was not saved or not deleted"
      what  = "The message in the log line says which of the two."
      means = "Evidence may be missing, or an image that was removed is still stored."
      first = "Read the message and err in the log lines, then the row in the guide."
      where = "event = 'report.evidence.copy_failed'"
    }
    "evidence.hold_lapsed" = {
      name  = "The hold on a report has run out"
      what  = "The log line has the ids in reportIds."
      means = "The report and its evidence can now be deleted by the clean-up."
      first = "Renew the hold in the dashboard if the authorities or a lawyer still need it."
      where = "event = 'report.hold.lapsed'"
    }
    "deletion.abandoned" = {
      name   = "An account deletion was given up"
      what   = "All tries are used up. The log line has the id of the account."
      means  = "That person cannot sign in, and their data is still here."
      first  = "Find the reason in the log lines, fix it, then follow Recovering an abandoned deletion in docs/account-deletion.md."
      urgent = true
      where  = "event = 'user.account.deletion_abandoned'"
      # Each account has one line only.
      silent_after = 1800
    }
    "deletion.unavailable" = {
      name   = "Accounts cannot be deleted"
      what   = "The API refused a deletion because it could not have finished it."
      means  = "Nobody can delete their account until this is fixed. Nothing was changed for the person who tried."
      first  = "Look at blockers in the log line. Only auth0_probe_failed: Auth0 did not answer for a moment."
      urgent = true
      where  = "event = 'user.account.deletion_unavailable'"
    }
    "deletion.photos_given_up" = {
      name   = "Photos of a deleted account are still stored"
      what   = "S3 refused to delete them, and all tries are used up."
      means  = "Photos that someone asked us to delete still exist."
      first  = "Check that the access key of the API may delete, then delete them by hand."
      urgent = true
      where  = "event = 'user.account.deletion_outbox.given_up'"
      # Each file is counted in one line only.
      silent_after = 1800
    }
    "deletion.stuck" = {
      name  = "An account deletion takes too long"
      what  = "Another try failed. The API keeps trying every hour."
      means = "The person is signed out, and their data is still here."
      first = "Read err in the log lines. Usually Auth0 or Apple did not answer, and the next run helps."
      where = "event = 'user.account.deletion_stuck'"
    }
    "deletion.apple_not_revoked" = {
      name   = "Sign in with Apple was not ended for a deleted account"
      what   = "Apple refused, or our Apple settings are missing."
      means  = "The rules of the App Store ask for this. It probably concerns every Apple account."
      first  = "Look at reason and err in the log line, and check the Apple settings in Render."
      urgent = true
      where  = "event = 'user.account.apple_revocation_failed' OR (event = 'user.account.apple_revocation_skipped' AND level = 50)"
    }
    "photos.not_deleted" = {
      name   = "Some deleted photos are still stored"
      what   = "They are gone from the app, but S3 did not delete the files."
      means  = "Photos that someone deleted still exist."
      first  = "Check that the access key of the API may delete. The clean-up of left-over photo files removes them where it is on."
      urgent = true
      where  = "event IN ('user.account.photos_purged', 'event.photos.purged', 'event.member.photos_purged', 'event.gallery.photos_purged') AND level = 50"
    }
    "photos.orphans_left" = {
      name  = "The clean-up of left-over photo files did not finish"
      what  = "Some files could not be deleted, or there were too many for one run."
      means = "Files of deleted photos stay stored for longer."
      first = "Look at failed and completed in the log line."
      where = "event = 'storage.orphan_reconcile.run_completed' AND (stopped IS NULL OR stopped IS FALSE) AND (failed > 0 OR completed IS FALSE)"
    }
    "photos.orphans_stopped" = {
      name  = "The clean-up of left-over photo files stopped itself"
      what  = "Too many files of one kind looked left over, so it kept them. Kind of file: {{tags.kind}}. If that is photos, it deleted nothing at all. The log line has the numbers in kinds."
      means = "The database may be empty, or restored to an older copy. The files are probably good."
      first = "Switch PHOTO_ORPHAN_RECONCILER_ENABLED off in Render, then check whether the database misses new photos. The guide has the next steps."
      where = "event = 'storage.orphan_reconcile.stopped'"
      facet = "kind"
    }
    "photos.orphans_kept" = {
      name  = "A left-over evidence file needs a look"
      what  = "The database knows nothing of it, and the clean-up never deletes evidence. The log line has the files in keys."
      means = "The database may miss a report, or the file was left behind."
      first = "Look the report up by the id in the key. The guide says when to keep the file."
      where = "event = 'storage.orphan_reconcile.kept'"
    }
    "notifications.credentials" = {
      name  = "Apple or Google refuses our notifications"
      what  = "The log line has the platform in platforms."
      means = "No notification arrives on those phones."
      first = "Check the push credentials in EAS."
      where = "event = 'notification.credentials_invalid'"
      page  = "notifications"
      lines = local.notification_lines
    }
    "notifications.key_refused" = {
      name  = "Expo refuses our requests to send notifications"
      what  = "Expo answered 401 or 403. The log line says which in status."
      means = "No notification leaves the API. Each is tried for about 2 hours, then it is lost."
      first = "Check EXPO_ACCESS_TOKEN in Render, and whether enhanced push security is on in Expo."
      where = "event = 'notification.expo.request_failed' AND status IN (401, 403)"
      page  = "notifications"
      lines = local.notification_lines
    }
    "notifications.given_up" = {
      name  = "A notification was given up"
      what  = "It may not have gone out, after about 2 hours of trying. There may be more: see the log lines."
      means = "It is not tried again, unless it is a reminder that a gallery closes, which is queued again while it is true."
      first = "Look at reason in the log lines. http or network: check the status page of Expo. Anything else may be our own error."
      where = "event = 'notification.given_up'"
      page  = "notifications"
      lines = local.notification_lines
    }
    "notifications.refused_later" = {
      name  = "Apple or Google did not take a notification"
      what  = "Expo had accepted it. The log line has the error in codes and reasons, and how many in messages."
      means = "It did not reach that phone. If the reason is about our app, no notification does."
      first = "Read codes and reasons in the log line, and look them up in the docs of Expo."
      where = "event = 'notification.receipt.refused'"
      page  = "notifications"
      lines = local.notification_lines
    }
    "jobs.switched_off" = {
      name  = "A background job is switched off"
      what  = "The API said so when it started: {{tags.event}}."
      means = "Its work is not done until it is on again."
      first = "Switch it on in Render, or take it off the list in infra/new-relic if it is off on purpose."
      where = "event IN (${join(", ", concat(
        ["'notification.sender.disabled'"],
        contains(var.optional_jobs, "user.account.deletion_reconcile") ? ["'user.account.deletion_reconciler.disabled'"] : [],
        contains(var.optional_jobs, "event.gallery_close") ? ["'event.gallery_close.disabled'"] : [],
        contains(var.optional_jobs, "photo.hash_backfill") ? ["'photo.hash_backfill.disabled'"] : [],
        contains(var.optional_jobs, "report.evidence_job") ? ["'report.evidence_job.disabled'"] : [],
      ))})"
      facet = "event"
    }
  })
}
