# Alerts in New Relic

Terraform for the emails we get when something is wrong with the hosted API.
Render sends the API's log lines to New Relic; the rules here watch them, and a
check from outside asks every minute whether the API answers.

- **The rules and their words**: [`states.tf`](modules/environment/states.tf)
  (something is wrong now, and a second email, "Fine again", says when it is
  over) and
  [`events.tf`](modules/environment/events.tf) (something happened).
- **What each alert means and what to do**:
  [alerting.md](../../api/docs/alerting.md). Every email links to its section.
- **One module per environment.** Staging is on. Production is in the code and
  creates nothing until `production_enabled = true`.

## The two switches

Both are off, and are set in `terraform.tfvars`.

| Switch | What it adds | What it costs |
| --- | --- | --- |
| `production_enabled` | The same alerts as staging, for production. Turn it on once production answers. | Nothing |
| `production_database_check` | Asks production's database every minute too, so an outage in a quiet hour is noticed within minutes instead of 30. | Up to about $19 a month at Neon's smallest size, because the database never sleeps then |

Why the second one is off, also at launch: [the database may sleep](../../api/docs/deployment.md#the-database-may-sleep).

## Set up once

1. **Create a user key** in New Relic: your name (bottom left) → API keys →
   Create a key → type **User**. It acts as you, so keep it in your password
   manager and nowhere else.
2. **Fill in the values**: `cp terraform.tfvars.example terraform.tfvars`, then
   the account's number and the addresses. Git ignores that file; this
   repository is public.
3. **State access**: your AWS user needs the `everglow-terraform-state` policy
   ([infra/README.md](../README.md#access)).

## Plan and apply

```sh
cd infra/new-relic
export AWS_PROFILE=<your profile>           # for the state only
read -rs TF_VAR_api_key && export TF_VAR_api_key   # paste the user key
terraform init
terraform plan
terraform apply
```

The first plan only adds. Apply from an up-to-date `main`, and never save the
plan with `-out`: that file contains the key.

**Then confirm the address.** New Relic sends each new address a verification
email, and nothing arrives there until it is confirmed. Afterwards open
Alerts → Destinations → Everglow alerts and use "Send test notification".

## Add a job or a rule

Name the job in `optional_jobs` in [`main.tf`](main.tf), or add the rule in
`states.tf` or `events.tf`. Then **apply twice**: first the dashboards, then
everything.

```sh
terraform apply -target='module.alerts["staging"].newrelic_one_dashboard.lines'
terraform apply
```

For production, write `production` in the first command. In one step the plan
stops with **"The expression result is null"**: the alert's text links to a new
dashboard page, and the provider plans no id for a page that doesn't exist yet.
Terraform warns that `-target` is not for routine use; here it is right. The
second plan also changes the links of alerts whose page moved.

## Test each rule once

An alert nobody has seen arrive doesn't count. On staging, and tell the team first:

| Alert | How |
| --- | --- |
| The API does not answer | Suspend the service in Render for 25 minutes. After about 3 minutes "does not answer" arrives, after about 20 "logs nothing", and once it is back, two "Fine again" |
| A job is failing | Put a wrong password into `DATABASE_URL` in Render for 40 minutes. The notification sender comes after at most 30 minutes, then the quarter-hour jobs |
| Many and most requests fail | Open the app a few times during that test |
| Reports | Report two test photos as intimate images: two emails, with two report ids |
| Everything else | Open each page of the two "lines behind the alerts" dashboards. An error there means the query is wrong; an empty table is fine. To see the email, lower the rule's threshold for a moment in New Relic, then run `terraform apply` to put it back |

Check in the first emails that the lines are apart, the time is right, and both
links open. Also look at what New Relic adds to them by itself, such as the
account number or other ids, and write that into
[photo-privacy.md](../../docs/photo-privacy.md).

## Good to know

- **"Fine again" comes later than the repair.** It waits until the counted time
  has passed once more without a problem: 5 minutes for failed requests, up to
  about 2 hours for an hourly job. New Relic says it reports the real end time.
- **Daily jobs have no "Fine again".** The next run is a day away: look at its
  log line.
- **One dead database sends about 6 emails**, one per job, and later as many
  "Fine again". New Relic can put a whole policy into one email, but then stays
  silent about any other rule that rings before the first is over.
- **Leave "Correlate and suppress noise" off** for these policies in New Relic.
  It can join two alerts of the same rule, and two reports must stay two emails.
- **A dashboard holds [25 pages](https://docs.newrelic.com/docs/apis/nerdgraph/examples/nerdgraph-dashboards/#dashboard-limits)**,
  one per rule here and one per job; the notification rules share one. With
  every optional job on `events` has all 25, so the next rule there must share a
  page too (`page` and `lines`). A test fails before the limit is passed.

## What it costs

Nothing, on New Relic's Free edition. It needs no card: past a limit it
stops instead of charging ([pricing](https://newrelic.com/pricing)).

| We use | Free includes | What would end it |
| --- | --- | --- |
| Log lines | 100 GB a month | More than that: **no data and no alerts until the next month**, or a paid edition. New Relic warns at 85% |
| About 50 rules per environment | 1,000 per policy, 4,000 per account | |
| 1 check a minute per environment | Ping checks have no monthly limit. The 500 free checks a month are for the other kinds, so don't change `type = "SIMPLE"` | |
| Email | 5 addresses | |
| Terraform and the dashboards | 1 full user; basic users are free without a limit | A second full user needs a paid edition |

Money is only possible if someone moves the account to a paid edition: then
data past 100 GB costs $0.40 per GB, and users cost too.
