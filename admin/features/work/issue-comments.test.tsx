import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { listComments } from "@/features/work/comments";
import { IssueComments } from "@/features/work/issue-comments";
import { firstPage } from "@/lib/list-page";

vi.mock("@/features/work/comments", () => ({ listComments: vi.fn(), isTheirs: () => false }));

type Comment = Awaited<ReturnType<typeof listComments>>["comments"][number];

const lena = { id: "lena", kind: "PERSON" as const, name: "Lena Moreau", handle: "lena.m" };
const commentOf = (at: number, body: string): Comment => ({
  id: `c${at}`,
  version: 1,
  body,
  author: lena,
  actingFor: null,
  createdAt: new Date(at),
  editedAt: null,
  mentions: { members: [], issues: [] },
});

it("draws the latest comments when all of them would be too much work for one page", async () => {
  // Almost half of what one text may ask of the parser, and still only a line of stars to draw.
  const text = `\`Code\` ${"\\*".repeat(700)}`;
  const comments = Array.from({ length: 20 }, (_, at) => commentOf(20 - at, text));
  vi.mocked(listComments).mockResolvedValue({ comments, nextCursor: null });
  const actor = { kind: "person" as const, id: "dana" };
  const { container } = render(await IssueComments({ actor, issueKey: "EV-9", page: firstPage } as never));

  const items = [...container.querySelectorAll(":scope > ul > li")];
  expect(items).toHaveLength(20);
  expect(items.filter((item) => item.querySelector("code"))).toEqual(items.slice(-4));
});
