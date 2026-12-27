import { describe, expect, it } from "vitest";
import { cursorOf, firstPage, type ListPage, nextPage, previousPage, readPage, writePage } from "@/lib/list-page";

const addressOf = (page: ListPage) => {
  const params = new URLSearchParams();
  writePage(params, page);
  return params.toString();
};

/** As Next.js hands over an address: a parameter that is there twice is a list. */
const read = (address: string) => {
  const params = new URLSearchParams(address);
  return readPage(
    Object.fromEntries(
      [...params.keys()]
        .map((key) => [key, params.getAll(key)] as const)
        .map(([key, all]) => [key, all.length > 1 ? all : all[0]]),
    ),
  );
};

/** Goes to a page by pressing Next, and loads each page from its address alone. */
const walkTo = (number: number) => {
  let page = firstPage;
  while (page.number < number) page = read(addressOf(nextPage(page, `c${page.number + 1}`)));
  return page;
};

describe("the page in the address", () => {
  it("adds nothing for the first page", () => {
    expect(addressOf(firstPage)).toBe("");
    expect(cursorOf(read(""))).toBeNull();
  });

  it("asks for the page it names", () => {
    expect(addressOf(walkTo(3))).toBe("page=3&after=c2&after=c3");
    expect(cursorOf(walkTo(3))).toBe("c3");
  });

  it("leads back page by page, through a reload each time", () => {
    let page: ListPage | null = walkTo(11);
    const starts = [];
    while (page) {
      starts.push(cursorOf(page));
      const previous = previousPage(page);
      page = previous && read(addressOf(previous));
    }
    expect(starts).toEqual(["c11", "c10", "c9", "c8", "c7", "c6", "c5", "c4", "c3", "c2", null]);
  });

  it("stops growing, and doesn't take the oldest page it remembers for the first", () => {
    let page = walkTo(500);
    expect(page.cursors).toHaveLength(10);
    for (let step = 0; step < 9; step++) page = previousPage(page)!;
    expect(page).toEqual({ number: 491, cursors: ["c491"] });
    expect(previousPage(page)).toBeNull();
  });

  it("carries any cursor unchanged", () => {
    const page = nextPage(firstPage, "a+b/c=&d,é");
    expect(read(addressOf(page))).toEqual(page);
  });

  it.each(["page=7", "after=", `after=${"c".repeat(256)}`, "page=3&after=c2&after="])(
    "reads %s as page 1",
    (address) => {
      expect(read(address)).toEqual(firstPage);
    },
  );

  it.each(["page=x&after=c2&after=c3", "page=1&after=c2&after=c3", "after=c2&after=c3", "page=2.5&after=c2&after=c3"])(
    "counts the pages itself in %s",
    (address) => {
      expect(read(address).number).toBe(3);
    },
  );
});
