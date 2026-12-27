// @vitest-environment node
import { getRewrittenUrl, unstable_getResponseFromNextConfig as respond } from "next/experimental/testing/server";
import { expect, it } from "vitest";
import nextConfig from "@/next.config";

const leadsTo = async (path: string) => {
  const url = getRewrittenUrl(await respond({ url: `https://admin.example.com${path}`, nextConfig }));
  return url && new URL(url).pathname;
};

it.each(["/nonsense", "/accounts/a/b/c", "/nonsense/v1.2"])("shows %s as a page that isn't there", async (path) => {
  expect(await leadsTo(path)).toBe("/page-not-found");
});

it.each(["/favicon.ico", "/robots.txt", "/_next/static/chunks/gone.js"])("leaves the file %s alone", async (path) => {
  expect(await leadsTo(path)).toBeNull();
});

it.each([
  ["x-robots-tag", "noindex, nofollow"],
  ["x-content-type-options", "nosniff"],
  ["referrer-policy", "same-origin"],
  ["cross-origin-opener-policy", "same-origin"],
])("sends %s with every page", async (name, value) => {
  const response = await respond({ url: "https://admin.example.com/reports", nextConfig });
  expect(response.headers.get(name)).toBe(value);
});
