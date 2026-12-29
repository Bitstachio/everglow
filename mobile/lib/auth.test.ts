import { toApiError } from "@/lib/api/errors";
import { authService } from "./auth";

const mockFindMe = jest.fn();
jest.mock("@/lib/api/generated", () => ({
  usersControllerFindMe: () => mockFindMe(),
  usersControllerCompleteOnboarding: jest.fn(),
}));

test("a connection failure is thrown so the caller can retry", async () => {
  const offline = toApiError({ request: {}, message: "Network Error" });
  mockFindMe.mockRejectedValue(offline);
  await expect(authService.getUserProfile()).rejects.toBe(offline);
});

test.each([500, 503, 429, 408])("a %i says nothing about the sign-in, so it is thrown too", async (status) => {
  const failure = toApiError({ response: { status } });
  mockFindMe.mockRejectedValue(failure);
  await expect(authService.getUserProfile()).rejects.toBe(failure);
});

test("an answer that can't be read is thrown as an error of the API", async () => {
  mockFindMe.mockRejectedValue(new TypeError("undefined is not an object"));
  await expect(authService.getUserProfile()).rejects.toMatchObject({ name: "ApiError" });
});

test.each([
  [401, "UNAUTHORIZED"],
  [403, "FORBIDDEN"],
  [404, "NOT_FOUND"],
])("a refusal from the API (%i) reads as no profile", async (status, code) => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  mockFindMe.mockRejectedValue(toApiError({ response: { status, data: { code } } }));
  await expect(authService.getUserProfile()).resolves.toBeNull();
});
