import { createApiError, createConnectionError, createSignInCheckError } from "@/lib/api/errors";
import { Alert } from "react-native";
import { offerSignInAgain, setSignInAgainHandler } from "./sign-in-again";

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
beforeEach(() => alert.mockClear());
afterAll(() => setSignInAgainHandler(null));

test("a login that can't be checked offers to sign in again, and says the photos stay", () => {
  const onSignInAgain = jest.fn();
  setSignInAgainHandler(onSignInAgain);

  expect(offerSignInAgain(createSignInCheckError(new Error("Auth0 is busy")))).toBe(true);

  const [title, body, buttons] = alert.mock.calls[0]!;
  expect(title).toBe("Can’t check your sign-in");
  expect(body).toMatch(/photos waiting to upload stay on this phone/);
  expect(body).not.toMatch(/sign out/i);
  expect(buttons?.map(({ text }) => text)).toEqual(["Not now", "Sign in again"]);
  expect(onSignInAgain).not.toHaveBeenCalled();
  buttons?.[1]?.onPress?.();
  expect(onSignInAgain).toHaveBeenCalledTimes(1);
});

test.each([
  ["no connection", createConnectionError(new Error("x"))],
  ["a server error", createApiError("x", { status: 500 })],
  ["a refusal", createApiError("x", { status: 403, code: "FORBIDDEN" })],
  ["anything else", new Error("x")],
])("%s doesn't", (_what, error) => {
  expect(offerSignInAgain(error)).toBe(false);
  expect(alert).not.toHaveBeenCalled();
});
