// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { POST } from "@/app/theme/route";

const choose = (body: string, url = "https://admin.example.com/theme") =>
  POST(new NextRequest(url, { method: "POST", body }));

describe("choosing a theme", () => {
  it("is remembered for a year, in a cookie with only the choice", async () => {
    const response = await choose("dark");
    expect(response.status).toBe(204);
    expect(response.cookies.getAll()).toMatchObject([
      { name: "theme", value: "dark", maxAge: 31_536_000, path: "/", sameSite: "lax", secure: true, httpOnly: true },
    ]);
  });

  it("forgets the choice again for System", async () => {
    expect((await choose("system")).cookies.get("theme")?.maxAge).toBe(0);
  });

  it.each(["", "blue", "Dark", "dark; path=/x"])("refuses %j", async (body) => {
    const response = await choose(body);
    expect(response.status).toBe(400);
    expect(response.cookies.getAll()).toEqual([]);
  });
});
