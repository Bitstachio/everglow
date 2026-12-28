# The email service, and the emails Auth0 sends for us. Without a Resend key none
# of this exists, and Auth0 sends its own emails from its own address.

locals {
  # The key is a secret; whether there is one is not, and the plan has to show it.
  manage_email = nonsensitive(var.resend_api_key != "")

  # Auth0's own default. Without it here, every plan could show a change.
  email_link_days = 5

  # Double braces are Auth0's placeholders. Keep the words as docs/voice.md wants them.
  emails = {
    verify_email = {
      subject = "Confirm your email"
      text    = "Tap the button to confirm that this is your email address."
      button  = "Confirm email"
      note    = "The button works for ${local.email_link_days} days. If you didn't sign up for Everglow, ignore this email."
    }
    verify_email_by_code = {
      subject = "Your Everglow code"
      text    = "Enter this code to confirm your email address."
      button  = null
      note    = "The code works for 15 minutes. If you didn't ask for it, ignore this email."
    }
    reset_email = {
      subject = "Choose a new password"
      text    = "Tap the button to choose a new password for Everglow."
      button  = "Choose a password"
      note    = "The button works once, for up to ${local.email_link_days} days. If you didn't ask for it, ignore this email. Your password stays the same."
    }
    reset_email_by_code = {
      subject = "Your code for a new password"
      text    = "Enter this code to choose a new password for Everglow."
      button  = null
      note    = "If you didn't ask for it, ignore this email. Your password stays the same."
    }
    blocked_account = {
      subject = "Sign-in is blocked"
      text    = "Someone entered a wrong password for your account too many times, so sign-in from their network is blocked. If that was you, tap the button and try again."
      button  = "Unblock sign-in"
      note    = "If it wasn't you, ignore this email. The tries came from {{ user.source_ip }}."
    }
  }
}

resource "auth0_email_provider" "resend" {
  count = local.manage_email ? 1 : 0

  name                 = "resend"
  enabled              = true
  default_from_address = var.email_from_address

  credentials {
    api_key = var.resend_api_key
  }
}

resource "auth0_email_template" "this" {
  for_each = { for name, email in local.emails : name => email if local.manage_email }

  # Auth0 takes our own texts only when it has an email service.
  depends_on = [auth0_email_provider.resend]

  template = each.key
  enabled  = true
  syntax   = "liquid"
  from     = "${var.email_from_name} <${var.email_from_address}>"
  subject  = each.value.subject
  body     = templatefile("${path.module}/email.html.tftpl", each.value)

  url_lifetime_in_seconds = each.value.button == null ? null : local.email_link_days * 24 * 60 * 60

  lifecycle {
    # Terraform deletes a template by turning that email off in Auth0, and then
    # nobody gets a reset email. So a plan that lost the key stops here. The README
    # says how to go back on purpose.
    prevent_destroy = true
  }
}
