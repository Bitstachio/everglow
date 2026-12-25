import { expect, it } from "vitest";
import { contentPolicy } from "@/lib/content-policy";

const partsOf = (policy: string) => policy.split("; ");

/** Written out on purpose: whoever takes one away or lets something in has to change it here too, and say why. */
const parts = [
  "default-src 'self'",
  "script-src 'self' 'nonce-abc'",
  "style-src 'self'",
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' blob:",
  "object-src 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
];

it("holds a page to exactly these parts", () => {
  expect(partsOf(contentPolicy("abc"))).toEqual(parts);
});

it("lets a page do two things more in development, and no others", () => {
  const more = partsOf(contentPolicy("abc", { isDevelopment: true })).filter((part) => !parts.includes(part));
  expect(more).toEqual(["script-src 'self' 'nonce-abc' 'unsafe-eval'", "style-src 'self' 'unsafe-inline'"]);
});
