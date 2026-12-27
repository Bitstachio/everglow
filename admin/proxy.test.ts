// @vitest-environment node
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { guard } from "@/lib/auth/guard";
import { contentPolicy } from "@/lib/content-policy";
import { proxy } from "@/proxy";

vi.mock("@/lib/auth/guard", () => ({ guard: vi.fn() }));

const visit = () => proxy(new NextRequest("https://admin.example.com/reports"));
const policyOf = (response: Response) => response.headers.get("content-security-policy");
const nonceOf = (response: Response) => /'nonce-([^']+)'/.exec(policyOf(response)!)![1]!;

beforeEach(() => void vi.mocked(guard).mockImplementation(async () => NextResponse.next()));

it("gives the page and the browser the same policy", async () => {
  const response = await visit();
  expect(policyOf(response)).toBe(contentPolicy(nonceOf(response)));
  expect(vi.mocked(guard).mock.lastCall![1]).toEqual({ "Content-Security-Policy": policyOf(response) });
});

it("never uses a nonce twice, or someone could guess it", async () => {
  expect(nonceOf(await visit())).not.toBe(nonceOf(await visit()));
});

it("covers what isn't a page too", async () => {
  vi.mocked(guard).mockResolvedValue(new NextResponse(null, { status: 401 }));
  expect(policyOf(await visit())).toContain("default-src 'self'");
});
