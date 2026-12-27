export type Env = {
  RESEND_API_KEY: string;
  RESEND_SEGMENT_ID: string;
  /** Comma-separated origins allowed to call this worker. */
  ALLOWED_ORIGINS?: string;
  /** Cloudflare's rate limiting binding. The limit itself is in wrangler.toml. */
  RATE_LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
};

/** The longest address mail servers accept (RFC 5321), and the longest part before the @. */
const EMAIL_MAX_LENGTH = 254;
const EMAIL_LOCAL_MAX_LENGTH = 64;
/** The rule browsers use for `type="email"`, plus a dot in the domain. Same as `isValidEmail` in landing/src/lib/waitlist.ts. */
const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** `{"email":"…"}` with the longest address is under 300 bytes. */
const BODY_MAX_BYTES = 1024;

const defaultOrigins = [
  "https://everglow.social",
  "https://www.everglow.social",
  "http://localhost:3000",
  "http://localhost:3001",
];

const parseOrigins = (value: string | undefined) =>
  (value ?? defaultOrigins.join(","))
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

const corsHeaders = (origin: string | null, allowed: string[]) => {
  const allowOrigin = origin && allowed.includes(origin) ? origin : (allowed[0] ?? "*");
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
};

const json = (body: unknown, status: number, headers: HeadersInit) => Response.json(body, { status, headers });

const isValidEmail = (email: string) =>
  email.length <= EMAIL_MAX_LENGTH && email.indexOf("@") <= EMAIL_LOCAL_MAX_LENGTH && EMAIL_RE.test(email);

/** The body as text, or null once it is over the limit. Counts what arrives, since Content-Length can be missing. */
const readSmallBody = async (request: Request): Promise<string | null> => {
  const reader = request.body?.getReader();
  if (!reader) return "";

  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > BODY_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
};

/** "Already exists" is a repeat signup. "Does not exist" is a wrong segment, and must not look like success. */
const isDuplicateContact = (status: number, message: string) =>
  status === 409 || (/already|exist/i.test(message) && !/(not|n't) exist/i.test(message));

/** Thin proxy: validate email, create a Resend contact in the waitlist segment. */
const handler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const allowed = parseOrigins(env.ALLOWED_ORIGINS);
    const origin = request.headers.get("Origin");
    const cors = corsHeaders(origin, allowed);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (request.method !== "POST") {
      return json({ error: "method_not_allowed" }, 405, cors);
    }

    if (origin && !allowed.includes(origin)) {
      return json({ error: "forbidden" }, 403, cors);
    }

    if (!env.RESEND_API_KEY || !env.RESEND_SEGMENT_ID || !env.RATE_LIMITER) {
      return json({ error: "misconfigured" }, 500, cors);
    }

    const { success } = await env.RATE_LIMITER.limit({ key: request.headers.get("CF-Connecting-IP") ?? "" });
    if (!success) {
      return json({ error: "rate_limited" }, 429, cors);
    }

    const text = await readSmallBody(request);
    if (text === null) {
      return json({ error: "too_large" }, 413, cors);
    }

    let body: { email?: unknown } | null;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ error: "invalid_json" }, 400, cors);
    }

    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!isValidEmail(email)) {
      return json({ error: "invalid_email" }, 400, cors);
    }

    const resendResponse = await fetch("https://api.resend.com/contacts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email,
        unsubscribed: false,
        segments: [{ id: env.RESEND_SEGMENT_ID }],
      }),
    });

    if (resendResponse.ok) {
      return json({ ok: true }, 200, cors);
    }

    const payload = (await resendResponse.json().catch(() => null)) as {
      message?: string;
      name?: string;
    } | null;
    const message = payload?.message ?? "";

    // Duplicate signup is fine — treat as success so the form stays quiet.
    if (isDuplicateContact(resendResponse.status, message)) {
      return json({ ok: true }, 200, cors);
    }

    // Without the message, which can repeat the address.
    console.error("resend_error", resendResponse.status, payload?.name);
    return json({ error: "upstream" }, 502, cors);
  },
};

export default handler;
