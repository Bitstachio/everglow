import { BadRequestException } from "@nestjs/common";
import { decodeKeysetCursor, encodeKeysetCursor, keysetAfter, keysetAfterOldest, toKeysetPage } from "./keyset-cursor";

describe("keyset cursor", () => {
  const id = "bbbbbbbb-1111-4222-8333-bbbbbbbbbbbb";
  const createdAt = new Date("2026-06-10T12:00:00.123Z");

  it("round-trips the sort keyset", () => {
    const cursor = encodeKeysetCursor({ createdAt, id });

    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeKeysetCursor(cursor)).toEqual({ createdAt, id });
  });

  it("keeps millisecond precision, which the tie-break on id depends on", () => {
    const decoded = decodeKeysetCursor(encodeKeysetCursor({ createdAt, id }));

    expect(decoded.createdAt.getTime()).toBe(createdAt.getTime());
  });

  it.each([
    ["not base64 of anything useful", "hello"],
    ["missing id", Buffer.from("2026-06-10T12:00:00.123Z").toString("base64url")],
    ["extra segment", Buffer.from(`2026-06-10T12:00:00.123Z|${id}|extra`).toString("base64url")],
    ["non-uuid id", Buffer.from("2026-06-10T12:00:00.123Z|not-a-uuid").toString("base64url")],
    ["unparseable timestamp", Buffer.from(`yesterday|${id}`).toString("base64url")],
    ["lossy timestamp format", Buffer.from(`2026-06-10T12:00:00Z|${id}`).toString("base64url")],
    ["a bare uuid, the pre-opaque cursor shape", id],
    ["a time before 1970", Buffer.from(`1969-12-31T23:59:59.999Z|${id}`).toString("base64url")],
    ["the year 0", Buffer.from(`0000-01-01T00:00:00.000Z|${id}`).toString("base64url")],
    ["the year 275760", Buffer.from(`+275760-09-13T00:00:00.000Z|${id}`).toString("base64url")],
    ["empty", ""],
  ])("rejects %s with 400", (_label, cursor) => {
    expect(() => decodeKeysetCursor(cursor)).toThrow(BadRequestException);
  });

  describe("keysetAfter", () => {
    it("adds no filter for the first page", () => {
      expect(keysetAfter(undefined)).toEqual([]);
    });

    it("selects the rows that sort after the cursor", () => {
      expect(keysetAfter(encodeKeysetCursor({ createdAt, id }))).toEqual([
        { OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }] },
      ]);
    });

    it("rejects a malformed cursor with 400, saying which value", () => {
      expect(() => keysetAfter("not-a-cursor")).toThrow(
        new BadRequestException('cursor "not-a-cursor" is not a valid format'),
      );
    });
  });

  describe("keysetAfterOldest", () => {
    it("adds no filter for the first page", () => {
      expect(keysetAfterOldest(undefined)).toEqual([]);
    });

    it("selects the rows that sort after the cursor, oldest first", () => {
      expect(keysetAfterOldest(encodeKeysetCursor({ createdAt, id }))).toEqual([
        { OR: [{ createdAt: { gt: createdAt } }, { createdAt, id: { gt: id } }] },
      ]);
    });

    it("rejects a malformed cursor with 400", () => {
      expect(() => keysetAfterOldest("not-a-cursor")).toThrow(
        new BadRequestException('cursor "not-a-cursor" is not a valid format'),
      );
    });
  });

  describe("toKeysetPage", () => {
    const rows = [1, 2, 3].map((n) => ({ id: `${n}${id.slice(1)}`, createdAt: new Date(createdAt.getTime() - n) }));

    it("returns an empty page with a null cursor for no rows", () => {
      expect(toKeysetPage([], 10)).toEqual({ items: [], nextCursor: null });
    });

    it("returns every row and no cursor when nothing was fetched beyond the limit", () => {
      expect(toKeysetPage(rows, 3)).toEqual({ items: rows, nextCursor: null });
    });

    it("drops the extra row and points the cursor at the last row kept", () => {
      expect(toKeysetPage(rows, 2)).toEqual({ items: rows.slice(0, 2), nextCursor: encodeKeysetCursor(rows[1]) });
    });
  });
});
