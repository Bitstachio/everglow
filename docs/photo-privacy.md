# Keeping photos private from staff

Users' photos are theirs. The API needs to read them to serve the app, but no person with AWS access should be able to browse them. The owner of an AWS account can never be locked out completely, since they can always change the rules. So the goal is that **nobody reads a photo by accident, and every deliberate read is recorded and reported**.

The Terraform is in `infra/`: each environment's bucket, bucket policy, key and read alert in `modules/photo-storage/` (one instance per environment in `photos.tf`), and what they share (the trail, the alert topic and the control-change alert) in `photo-privacy.tf`.

## The layers

| Layer         | What it does                                                                                                                      | Where                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Bucket policy | Denies `s3:GetObject` to everyone except the API and the image processor's Lambda session, admins included. An explicit Deny beats any Allow.                   | `aws_s3_bucket_policy.photos`  |
| KMS key       | New photos are encrypted with a key only the API and image processor may use. Admins can manage the key but not decrypt with it.                      | `aws_kms_key.photos`           |
| CloudTrail    | Records every read and write of a photo, and every write to the account's configuration, in `everglow-audit-logs-dev` for a year. | `aws_cloudtrail.photos_access` |
| Alerts        | Emails when anyone but the API or image processor reads or tries to read a photo, or when a bucket policy, a key, the trail, the image processor function or its role, or an API user's access keys or permissions change. | `aws_cloudwatch_event_rule.*`  |

**Moderators look at evidence through the API, not through a link.** `GET /admin/reports/:reportId/evidence` streams the object with `Cache-Control: no-store`. To S3 that read is the API, which the read alert allowlists, so S3 cannot say who looked. The API can: each request carries the moderator's token and writes one `report.evidence.viewed` line with their id, which is itself an alert (a page for child safety; [alerting.md](../api/docs/alerting.md)). A presigned URL would have been anyone's for five minutes once copied, with no record of who opened it or how often, so moderation no longer presigns. A profile picture on an account's page (`GET /admin/users/:userId/picture`) is streamed in the same way. Each look is in the audit log and writes one `user.picture.viewed` line, which is no alert.

**The app is unaffected.** Phones upload and download through URLs the API presigns with its own credentials. To AWS, every one of those requests is the API. That is also why S3 asks KMS on the API's behalf, and why the key trusts the API. The image processor role also reads originals and writes derivatives; its normal reads are excluded from the person-read alert. It cannot read derivatives or moderation evidence through its IAM policy.

**The image processor counts as the processor only when Lambda runs it.** The bucket policy exempts only the session Lambda opens for the function (`<role id>:everglow-image-processor-dev`), not every session of the role. A bucket policy cannot tell Lambda from a person who assumes the role under the same session name: `lambda:SourceFunctionArn` is only allowed in identity policies. So the read alert also checks `userIdentity.inScopeOf.credentialsIssuedTo` in CloudTrail, which Lambda sets to the function it gave the credentials to and `AssumeRole` does not. A read in the processor's name without it alerts like any other person's read.

**Getting past the controls is visible.** Reading a photo as a person means one of these:

- rewriting the bucket policy,
- rewriting the key policy,
- turning off the trail,
- changing the image processor's code or configuration (`CreateFunction`, `UpdateFunctionCode`, `UpdateFunctionConfiguration`, which covers layers, environment and role),
- changing who can assume its role or what the role may do (`UpdateAssumeRolePolicy`, `PutRolePolicy`, `DeleteRolePolicy`, `AttachRolePolicy`, `DetachRolePolicy`, and the permissions boundary calls), or
- creating or reactivating an access key for an IAM user the API signs in as, or changing what that user may do (`CreateAccessKey`, `UpdateAccessKey`, `PutUserPolicy`, `AttachUserPolicy` and the like).

Each one is itself alerted. Applying Terraform that redeploys the image processor calls `UpdateFunctionCode`, so a deploy raises the same alert as a bucket policy change.

## What is kept about photos and their readers, and for how long

Logs and alerts name people by opaque ids, object keys (which contain the uploader's user id) and, in a few places, IP addresses. None of them holds a photo or free text a user wrote.

| Record | Where | Holds | Kept | Set in |
| --- | --- | --- | --- | --- |
| API logs | New Relic | User, event, report and photo ids, request method and path, error details. No headers, bodies, emails or tokens ([logging conventions](../api/docs/logging-conventions.md)). | 30 days | New Relic's data retention, not in this repository |
| Image processor logs | CloudWatch Logs, `/aws/lambda/everglow-image-processor-dev` | Bucket and object keys of the photos it processed, and its errors | 14 days | `aws_cloudwatch_log_group.image_processor` |
| Failed photo notifications | SQS, `everglow-photo-uploads-dlq-dev` | The S3 notification: bucket, object key, and the uploader's IP address as S3 recorded it | 14 days | `aws_sqs_queue.photo_uploads_dlq` |
| CloudTrail | S3, `everglow-audit-logs-dev` | Every read and write of a photo object (key, caller, IP address, time) and every configuration write in the account | 365 days, then expired | `aws_s3_bucket_lifecycle_configuration.audit_logs` |
| Alert email about the API | The mailboxes in `alert_emails` of `infra/new-relic` | What is wrong, since when, the first step, and links to the log lines and the guide. An alert on a report names the report's id and its reason. Our text has no other ids, names, photos, IP addresses or error texts. New Relic adds details of its own, such as the alert's name and time. | Not enforced: as long as the mailbox keeps it. New Relic keeps the alert for as long as its own retention. | `infra/new-relic/modules/environment` |
| Alert email about the photo controls | The mailboxes in `alert_emails` | Photo read alerts: the object key, the caller and their IP address. Control change alerts: the caller and their IP address. Image processor alarms: the alarm and the queue, no ids. | Not enforced: as long as the mailbox keeps it. SNS keeps nothing once delivered. Delete an alert once what it raised is closed. | `aws_sns_topic.security_alerts` |
| Alarm metrics and history | CloudWatch | Counts and alarm state changes, no ids | 15 months (metrics), 30 days (history), both fixed by AWS | `aws_cloudwatch_metric_alarm.photo_uploads_dlq` |

**The audit bucket's protections.** Public access is blocked, non-TLS requests are refused, only CloudTrail may write to it and only for this trail, and log file validation writes signed digests, so a changed or deleted log file can be detected (`aws cloudtrail validate-logs`). Turning the trail off or changing it is alerted. It is encrypted with S3-managed keys, not KMS, and has no versioning or Object Lock: someone with S3 rights in the account can delete the logs, and that is not alerted. The production plan below moves them to a separate account with Object Lock.

## When an alert is not a known action

An alert that nobody can match to an approved action (a deploy, a Terraform apply, a break-glass read) is a confidentiality incident. Contain it first, then enter it in the [confidentiality incident register](./incident-register.md), which says what each entry records and who must be told.

## Dev versus production

In dev:

- **The API's key is shared with the mobile developers** ([local-setup.md](../api/docs/local-setup.md)). Anyone with it can read photos, and to AWS they look like the API, so no alert fires. This is acceptable for test photos. In production the API's credentials never leave the server.
- **`allow_human_photo_reads = true`** in `terraform.tfvars` lifts the read block for debugging. Applying it changes the bucket policy, which raises an alert. It only opens photos from before the KMS key: newer ones stay unreadable to people, because only the API and image processor may decrypt them. To see one of your own test photos, open it in the app.
- **Files can still be listed, and the bucket policy is not locked,** so Terraform can keep changing it.
- **Photos uploaded before the KMS key existed** keep S3-managed encryption. The bucket policy still blocks reading them.

In staging (`everglow-photos-staging`, the same module and controls as dev):

- **The API signs in with an access key,** as the IAM user `everglow-api-staging`, which opens only this bucket.
- **Every object expires after 30 days.** Staging holds test data; its database keeps the rows, so an older photo shows as missing.

In production (`everglow-photos-production`, the same module and controls as staging):

- **The API signs in with an access key,** as the IAM user `everglow-api-production`. Render's Hobby plan can't give a service an AWS role. The key opens only this bucket, is kept only in Render and is replaced every 90 days ([infra/README.md](../infra/README.md#the-hosted-apis-access-keys)).
- **A leaked key is the main risk.** Whoever holds it reads photos as the API, so the read alert stays silent until the key is disabled. CloudTrail still records each read and its IP address.
- **Objects are kept until the API deletes them.** Production is not test data.

Production, before launch (EV-37):

- A separate AWS account, and an API role whose credentials never leave the server.
- The bucket policy is also locked against edits, except by a break-glass role.
- Logs go to a separate account, with Object Lock so nobody can delete them.
- Photos are viewed for moderation only through the Admin dashboard, and every view is audited.
- For the rare legitimate need outside the dashboard, such as a legal request or an incident, a break-glass role may read and decrypt photos. Assuming it needs MFA, it can be scoped to one object and a short session, and every use fires the existing alerts. A short written process says who approves it and where the reason is recorded.

## Applying

```sh
cd infra
cp terraform.tfvars.example terraform.tfvars   # set alert_emails; the repo is public, keep it out of git
# Build the image-processor artifact first from the repository root:
# (cd functions/image-processor && pnpm install --frozen-lockfile && pnpm build)
# Use your own admin AWS profile; Terraform no longer selects one.
terraform init
terraform plan
terraform apply
```

AWS then emails a confirmation link to each address in `alert_emails`. Alerts arrive only after it is clicked. CloudTrail delivers events a few minutes after they happen, so an alert can take up to about 15 minutes.

The state is shared in S3 and locked while anyone plans or applies; who applies and how is in [infra/README.md](../infra/README.md).
