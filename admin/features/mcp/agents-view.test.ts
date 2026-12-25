import { describe, expect, it } from "vitest";
import { agentsHref, readAgentsView } from "@/features/mcp/agents-view";

const ID = "00000000-0000-4000-8000-000000000001";
const CURSOR = Buffer.from(JSON.stringify(["2026-12-21T10:00:00.000Z", ID])).toString("base64url");

describe("the address of the Agents page", () => {
  it.each([
    "/agents",
    "/agents?show=ended",
    `/agents?page=2&after=${CURSOR}`,
    `/agents?show=ended&page=2&after=${CURSOR}`,
  ])("%s leads back to itself", (address) => {
    const params = Object.fromEntries(new URL(address, "https://example.com").searchParams.entries());
    expect(agentsHref(readAgentsView(params))).toBe(address);
  });

  it.each([{ show: "everything" }, { after: "nonsense", page: "2" }, { show: ["ended", "ended"] }])(
    "reads what it doesn't know as the first page: %j",
    (params) => expect(agentsHref(readAgentsView(params))).toBe("/agents"),
  );
});
