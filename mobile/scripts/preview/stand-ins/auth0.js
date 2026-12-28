// Stands in for lib/auth0.ts. Nothing contacts Auth0: the preview says who is signed in.
import { router } from "expo-router";
import { TextInput } from "react-native";

export { isDatabaseIdentity } from "@/lib/auth0-identity";

const ada = { sub: "auth0|preview", email: "ada@example.com", name: "Ada Lovelace" };
// `pnpm preview smoke` signs in more than one person.
const who = () => {
  const email = globalThis.__preview?.email ?? ada.email;
  return email === ada.email ? ada : { sub: `auth0|${email}`, email };
};
const signedIn = () => globalThis.__preview?.signedIn === true;

export const auth0 = {};
export const isAuth0Configured = () => true;
export const isUserCancellation = () => false;
export const isTokenRenewalOffline = () => false;
export const loginWithUniversalLogin = async () => {
  // `pnpm preview smoke` shows a plain login page here.
  await globalThis.__preview?.logIn?.();
  return who();
};
export const getSignedInIdentity = async () => (signedIn() ? who() : null);
export const getAccessToken = async () => (signedIn() ? "preview-token" : null);
export const hasValidSession = async () => signedIn();
export const sessionStillValid = async () => true;
export const logoutFromAuth0 = async () => globalThis.__preview?.logOut?.();
export const clearLocalCredentials = async () => {};
export const openPasswordChangeTicket = async () => ({ type: "cancel" });

// The preview opens screens with the app's own router.
globalThis.__router = router;

// React Native Web has currentlyFocusedField but not its newer name.
const { State } = TextInput;
if (State && !State.currentlyFocusedInput) State.currentlyFocusedInput = State.currentlyFocusedField ?? (() => null);
