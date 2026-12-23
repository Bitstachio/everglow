import type {
  AccountDeletionPreviewResponseDto,
  ApiErrorDto,
  BlockedUserListResponseDto,
  PhotoListResponseDto,
  ReportListResponseDto,
} from "../../lib/api/generated/types.gen";
import type { World } from "./data";

export type Request = { method: string; path: string; query: URLSearchParams; body: unknown; world: World };
/** What the made-up API answers. "offline" is a request that never arrives. */
export type Answer = { data: unknown; status?: number } | { code: ApiErrorDto["code"]; status: number } | "offline";
export type Api = (request: Request) => Answer | undefined;

const one = <T extends { id: string }>(items: T[], id: string): Answer => {
  const data = items.find((item) => item.id === id);
  return data ? { data } : { code: "NOT_FOUND", status: 404 };
};

/** The reads most screens need. A scenario answers the rest, and everything that writes. */
export const defaultApi: Api = ({ method, path, world }) => {
  if (method !== "GET") return undefined;
  switch (path) {
    case "/users/me":
      return { data: world.me };
    case "/users/me/limits":
      return { data: world.limits };
    case "/users/me/blocks":
      return { data: { items: [] } satisfies BlockedUserListResponseDto };
    case "/users/me/deletion-preview":
      return { data: { events: [] } satisfies AccountDeletionPreviewResponseDto };
    case "/events":
      return { data: world.events };
  }
  if (/^\/events\/invites\/[^/]+\/preview$/.test(path)) return { data: world.invite };

  const [kind, id, list] = path.split("/").filter(Boolean);
  if (kind === "photos" && !list) return one(world.photos, id);
  if (kind !== "events") return undefined;
  switch (list) {
    case undefined:
      return one(world.events, id);
    case "participants":
      return { data: world.people };
    case "photos":
      return { data: { items: world.photos, nextCursor: null } satisfies PhotoListResponseDto };
    case "reports":
      return { data: { items: [], nextCursor: null } satisfies ReportListResponseDto };
  }
  return undefined;
};
