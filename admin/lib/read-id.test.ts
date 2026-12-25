import { describe, expect, it } from "vitest";
import { readId } from "@/lib/read-id";

const ID = "e0000000-0000-4000-8000-000000000001";

describe("readId", () => {
  it("takes an ID as people paste it", () => {
    expect(readId(` ${ID.toUpperCase()}\n`)).toBe(ID);
  });

  it.each(["", "e0000000", `${ID}/evidence`, `../${ID}`])("refuses %j", (value) => {
    expect(readId(value)).toBeNull();
  });
});
