/** Same rule as the worker's (workers/waitlist/src/index.ts), so the form can say what is wrong before sending. */
const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const EMAIL_MAX_LENGTH = 254;
const EMAIL_LOCAL_MAX_LENGTH = 64;

export const WAITLIST_URL = process.env.NEXT_PUBLIC_WAITLIST_URL?.trim() ?? "";

export const isValidEmail = (value: string) => {
  const email = value.trim();
  return email.length <= EMAIL_MAX_LENGTH && email.indexOf("@") <= EMAIL_LOCAL_MAX_LENGTH && EMAIL_RE.test(email);
};

export type WaitlistSubmitResult =
  { ok: true } | { ok: false; reason: "invalid_email" | "not_configured" | "network" | "upstream" };

/** POST `{ email }` to the waitlist worker. Secrets stay on the worker. */
export const submitWaitlistEmail = async (email: string): Promise<WaitlistSubmitResult> => {
  const trimmed = email.trim().toLowerCase();
  if (!isValidEmail(trimmed)) {
    return { ok: false, reason: "invalid_email" };
  }

  if (!WAITLIST_URL) {
    return { ok: false, reason: "not_configured" };
  }

  try {
    const response = await fetch(WAITLIST_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: trimmed }),
    });

    if (!response.ok) {
      return { ok: false, reason: "upstream" };
    }

    return { ok: true };
  } catch {
    return { ok: false, reason: "network" };
  }
};
