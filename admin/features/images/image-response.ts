import "server-only";
import { ApiError } from "@/lib/api/api-error";
import type { OpenedImage } from "@/lib/api/images";
import { readId } from "@/lib/read-id";

const NO_STORE = { "Cache-Control": "private, no-store" };

const refuse = (code: string, status: number, retryAfter: number | null = null) =>
  Response.json(
    { code },
    { status, headers: { ...NO_STORE, ...(retryAfter === null ? {} : { "Retry-After": String(retryAfter) }) } },
  );

/** Passes the image of a report or an account on to the browser as it arrives. Nothing keeps a copy on the way, and the token stays here. */
export const imageResponse = async (param: string, open: (id: string) => Promise<OpenedImage>): Promise<Response> => {
  const id = readId(param);
  if (!id) return refuse("NOT_FOUND", 404);

  try {
    const { type, body } = await open(id);
    return new Response(body, {
      headers: {
        ...NO_STORE,
        "Content-Type": type,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    // No answer, or one that makes no sense, is a fault behind us and not the browser's.
    const isRefusal = error.status !== null && error.status >= 400;
    return refuse(error.code, isRefusal ? error.status! : 502, error.retryAfter);
  }
};
