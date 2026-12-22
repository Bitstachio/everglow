import { escapeLike, parseLookupSearch } from "./lookup-search";

describe("parseLookupSearch", () => {
  it("reads an id as an id, in either case and with spaces around it", () => {
    const id = "3f8a1c52-7b0e-4d6a-9c41-5e2b7d90a1f3";

    expect(parseLookupSearch(` ${id} `)).toEqual({ id });
    expect(parseLookupSearch(id.toUpperCase())).toEqual({ id: id.toUpperCase() });
  });

  it.each(["petra", "3f8a1c52", "3f8a1c52-7b0e-4d6a-9c41-5e2b7d90a1f3x"])("reads %s as text", (text) => {
    expect(parseLookupSearch(`${text} `)).toEqual({ text });
  });
});

describe("escapeLike", () => {
  it("escapes what LIKE reads as a pattern, and nothing else", () => {
    expect(escapeLike("r_w%h\\i.t")).toBe("r\\_w\\%h\\\\i.t");
  });
});
