import { usersControllerCompleteOnboarding, usersControllerFindMe } from "@/lib/api/generated";
import type { CreateUserDetailsDto, UserResponseDto } from "@/lib/api/generated";
import { unwrapEnvelope } from "@/lib/api/envelope";
import { toApiError, type ApiError } from "@/lib/api/errors";

export type User = UserResponseDto;
export type OnboardingData = CreateUserDetailsDto;

/** The API's final answer: a 4xx, except the ones that pass (a timeout, a rate limit). */
const isRefusal = ({ status }: ApiError) =>
  status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;

export const authService = {
  /**
   * The signed-in person, or null when the API refuses. Throws an `ApiError` when
   * the API can't be reached or fails (a 500), which says nothing about the
   * sign-in, so callers can offer to retry instead of signing out.
   */
  getUserProfile: async (): Promise<User | null> => {
    try {
      const { data } = await usersControllerFindMe({ throwOnError: true });
      return unwrapEnvelope(data);
    } catch (caught) {
      const error = toApiError(caught);
      if (!isRefusal(error)) throw error;
      console.error("Get user profile error:", error);
      return null;
    }
  },

  completeOnboarding: async (data: OnboardingData): Promise<User> => {
    const { data: body } = await usersControllerCompleteOnboarding({ body: data, throwOnError: true });
    return unwrapEnvelope(body);
  },
};
