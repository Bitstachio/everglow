import { ApiError } from "@/lib/api/api-error";

/** Null when the API says that there is no such thing, or that it is deleted. Any other failure stays one. */
export const orNotFound = async <T>(asked: Promise<T>): Promise<T | null> => {
  try {
    return await asked;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && error.code === "NOT_FOUND") return null;
    throw error;
  }
};
