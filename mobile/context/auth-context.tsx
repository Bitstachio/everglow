import React, { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { focusManager, hydrate, onlineManager, useQueryClient } from "@tanstack/react-query";
import { CantConnectScreen, type CantConnectReason } from "@/components/cant-connect-screen";
import { LaunchCurtain } from "@/components/launch-screen";
import i18n from "@/i18n/instance";
import { router } from "expo-router";
import { authService, OnboardingData, User } from "@/lib/auth";
import { setSuspendedHandler, setUnauthorizedHandler } from "@/lib/api/axios-instance";
import { isApiError, isConnectionError, isSignInCheckError } from "@/lib/api/errors";
import { runAccountCleared, type AccountClearedReason } from "@/lib/account-cleared";
import { runBeforeSignOut, type SignOutReason } from "@/lib/before-sign-out";
import { clearImageCaches } from "@/lib/image-cache";
import { clearPendingInvite, takeLandingRoute } from "@/lib/pending-invite";
import { createSessionPersister } from "@/lib/query/session-persister";
import { resolveWithin } from "@/lib/resolve-within";
import { readSessionSnapshot, type SessionSnapshot } from "@/lib/session-cache";
import { clearSharedFiles } from "@/lib/shared-files";
import { describeSignInFailure, signInFailureMessage } from "@/lib/sign-in-failure";
import { askForLoginPage, asksForLoginPage, forgetSignedIn, lastSignedInAs, noteSignedIn } from "@/lib/sign-in-note";
import { View } from "react-native";
import {
  clearLocalCredentials,
  getSignedInIdentity,
  hasValidSession,
  isAuth0Configured,
  isUserCancellation,
  loginWithUniversalLogin,
  logoutFromAuth0,
  type SignedInIdentity,
} from "@/lib/auth0";

interface AuthContextType {
  user: User | null;
  /** Who Auth0 says is signed in (subject, email, name), from sign-in until sign-out. */
  identity: SignedInIdentity | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isOnboarded: boolean;
  /** Suspended by the platform: the account can only read and delete itself (14.13). */
  isSuspended: boolean;
  login: () => Promise<void>;
  signup: () => Promise<void>;
  /** Signs out and goes to `to`, the welcome by default. `reason` says whether the account was just deleted. */
  logout: (to?: SignedOutRoute, reason?: SignOutReason) => Promise<void>;
  /**
   * Ends a session Auth0 already revoked, as a password change does: forgets the
   * credentials and the account on this phone like a 401, keeps unfinished uploads
   * for the same person, and opens the welcome with the signed-out slip (01.8),
   * which names the password change that ended the session.
   */
  endExpiredSession: () => Promise<void>;
  completeOnboarding: (data: OnboardingData) => Promise<void>;
  refreshProfile: () => Promise<User | null>;
  updateUser: (user: User) => void;
  error: string | null;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const ONBOARDING_ROUTE = "/onboarding" as const;
const LOGIN_ROUTE = "/login" as const;
const SUSPENDED_ROUTE = "/account-suspended" as const;
const ACCOUNT_DELETED_ROUTE = "/account-deleted" as const;

/**
 * How long a launch waits to hear who is signed in before it opens the session
 * saved on this phone. A valid token answers from the phone in milliseconds;
 * one due for renewal needs Auth0, which can take as long as the network does.
 */
export const IDENTITY_WAIT_MS = 1000;

/**
 * The session saved on this phone for the person signed in: who Auth0 names, or
 * while it can't say, who signed in last. Without either, none.
 */
const savedSessionOf = (signedIn: SignedInIdentity | null | undefined): SessionSnapshot | null => {
  const sub = signedIn?.sub ?? lastSignedInAs();
  const saved = sub === undefined ? null : readSessionSnapshot({ sub });
  return saved?.identity?.sub === sub ? saved : null;
};

/**
 * Whether a saved session opens although Everglow didn't confirm it. When nothing
 * answered it does, as offline. When Everglow answered with an error (a 500, a
 * 429), it does only once Auth0 has said who is signed in.
 */
const opensUnconfirmed = (error: unknown, signedIn: SignedInIdentity | null | undefined) =>
  isApiError(error) && (isConnectionError(error) || !!signedIn);

/** How often a profile opened from the phone is asked for again while the app stays open. */
export const PROFILE_RELOAD_INTERVAL_MS = 30_000;

/**
 * Whether a saved session can open before Everglow has confirmed it: only one
 * that opens Home. A suspended account, or one still onboarding, waits for the
 * answer, since that may have changed.
 */
const opensWithoutAsking = ({ profile }: SessionSnapshot) => profile.isOnboarded && !profile.suspendedAt;

/** Calls `ask` when the phone reconnects and when the app comes to the front, until the returned function is called. */
const onReturn = (ask: () => void) => {
  const stopOnline = onlineManager.subscribe((online) => {
    if (online) ask();
  });
  const stopFocus = focusManager.subscribe((focused) => {
    if (focused) ask();
  });
  return () => {
    stopOnline();
    stopFocus();
  };
};

/** A step to repeat, and why it failed. */
type PendingStep = { run: () => Promise<User | null>; reason: CantConnectReason };

const pendingAfter = (run: PendingStep["run"], error: unknown): PendingStep => ({
  run,
  reason: isSignInCheckError(error) ? "signIn" : isConnectionError(error) ? "unreachable" : "problem",
});

/**
 * Where signing out lands: the welcome, or Deleted (14.12) after deleting the
 * account, with the choice made for the photos and `apple=1` for a Sign in with
 * Apple account.
 */
type SignedOutRoute = typeof LOGIN_ROUTE | typeof ACCOUNT_DELETED_ROUTE | `${typeof ACCOUNT_DELETED_ROUTE}?${string}`;

/** The files an account leaves on this phone: every cached image, and the photos last shared. */
const clearSavedFiles = () => {
  clearImageCaches();
  clearSharedFiles();
};

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [identity, setIdentity] = useState<SignedInIdentity | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isInitialized, setIsInitialized] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The step that got no usable answer from Everglow, repeated by Try again.
  const [pendingStep, setPendingStep] = useState<PendingStep | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  const retryingRef = useRef(false);
  // The phone came back during a retry, which may have been waiting on the old connection: one more follows it.
  const retryAgainRef = useRef(false);
  // The profile came from this phone, which is how a launch opens without
  // waiting; it's loaded again behind the screen, as soon as Everglow answers.
  const [profileFromPhone, setProfileFromPhone] = useState(false);
  const queryClient = useQueryClient();
  const [persister] = useState(() => createSessionPersister(queryClient));

  useEffect(() => () => persister.stop(), [persister]);

  useEffect(() => {
    if (identity) noteSignedIn(identity.sub);
  }, [identity]);

  // What was opened from this phone is already on disk; saving it again would only
  // make it look newer than it is.
  useEffect(() => {
    persister.setSession(user && !profileFromPhone ? { userId: user.id, identity, profile: user } : null);
  }, [persister, user, identity, profileFromPhone]);

  // Avoid stale closures when the 401 handler is invoked from the interceptor.
  const handleSessionExpiredRef = useRef<(code?: string) => void>(() => {});
  // Set by a deliberate sign-out until the next sign-in. A deleted account's
  // token answers 401 at once, and a refetch racing the sign-out must not turn
  // Deleted (14.12) into the signed-out welcome.
  const signedOutRef = useRef(false);
  // Set when a session ends on its own, until the next sign-in: where the person lands says why.
  const sessionEndedRef = useRef(false);
  const userRef = useRef<User | null>(null);
  const checkingSuspensionRef = useRef(false);
  // Goes up each time an account is cleared, so an answer asked for before that is known to be late.
  const clearedCountRef = useRef(0);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const routeForUser = useCallback((profile: User | null) => {
    // An invite link opens over the welcome, which would stay underneath, one back press away.
    if (router.canDismiss()) router.dismissAll();
    if (!profile) {
      router.replace(LOGIN_ROUTE);
      return;
    }
    if (profile.suspendedAt) {
      router.replace(SUSPENDED_ROUTE);
      return;
    }
    // An invite opened before sign-in waits through onboarding (06.3).
    router.replace(profile.isOnboarded ? takeLandingRoute() : ONBOARDING_ROUTE);
  }, []);

  // Home's own refused requests and the launch's reload can both find the suspension; one of them moves the person on.
  const openSuspended = useCallback((profile: User) => {
    if (userRef.current?.suspendedAt) return;
    userRef.current = profile;
    router.replace(SUSPENDED_ROUTE);
  }, []);

  const refreshProfile = useCallback(async (): Promise<User | null> => {
    const clearedCount = clearedCountRef.current;
    const profile = await authService.getUserProfile();
    // No profile means Everglow refused. A refusal that ends the session comes through the 401 handler.
    if (!profile || clearedCount !== clearedCountRef.current) return null;
    setUser(profile);
    return profile;
  }, []);

  // Nothing cached for one account may show to the next one signed in on this
  // phone. An expired session keeps the account's unfinished uploads on disk
  // for when the same person signs back in; sign-out and deletion remove them.
  // The saved session, every cached image and the photos last shared go with
  // it, whatever the reason.
  const clearAccount = useCallback(
    (reason: AccountClearedReason) => {
      clearedCountRef.current += 1;
      persister.clear();
      forgetSignedIn();
      queryClient.clear();
      clearSavedFiles();
      clearPendingInvite();
      runAccountCleared(reason);
      setProfileFromPhone(false);
      setUser(null);
      setIdentity(null);
    },
    [queryClient, persister],
  );

  const handleSessionExpired = useCallback(
    async (code?: string, passwordChanged = false, reason: AccountClearedReason = "sessionExpired") => {
      if (signedOutRef.current) return;
      sessionEndedRef.current = true;
      await clearLocalCredentials();
      // A sign-out that began meanwhile clears the account and picks where to
      // land: a delete asked for again and refused because it was already done.
      if (signedOutRef.current) return;
      // An account deleted, or being deleted, is gone for this phone: nothing it
      // left may remain, unlike an expired session the same person signs back into.
      const deleted = code === "ACCOUNT_DELETED";
      const deleting = code === "ACCOUNT_DELETION_IN_PROGRESS";
      if (deleted || deleting) signedOutRef.current = true;
      clearAccount(deleted || deleting ? "signedOut" : reason);
      if (deleted) {
        router.replace(ACCOUNT_DELETED_ROUTE);
        return;
      }
      // The welcome shows the signed-out slip (01.8), or says the account is
      // being deleted, instead of a blank start.
      router.replace({
        pathname: LOGIN_ROUTE,
        params: deleting ? { deleting: "1" } : { signedOut: passwordChanged ? "password" : "1" },
      });
    },
    [clearAccount],
  );

  const endExpiredSession = useCallback(() => handleSessionExpired(undefined, true), [handleSessionExpired]);

  useEffect(() => {
    handleSessionExpiredRef.current = (code) => {
      void handleSessionExpired(code);
    };
  }, [handleSessionExpired]);

  useEffect(() => {
    setUnauthorizedHandler((code) => handleSessionExpiredRef.current(code));
    return () => setUnauthorizedHandler(null);
  }, []);

  // A suspension that starts mid-session: requests start answering
  // ACCOUNT_SUSPENDED, so reload the account once and land on 14.13.
  const handleSuspended = useCallback(async () => {
    if (checkingSuspensionRef.current || !userRef.current || userRef.current.suspendedAt) return;
    checkingSuspensionRef.current = true;
    try {
      const profile = await refreshProfile();
      if (profile?.suspendedAt) openSuspended(profile);
    } catch {
      // The next refused request checks again.
    } finally {
      checkingSuspensionRef.current = false;
    }
  }, [refreshProfile, openSuspended]);

  useEffect(() => {
    setSuspendedHandler(() => void handleSuspended());
    return () => setSuspendedHandler(null);
  }, [handleSuspended]);

  const openSavedSession = useCallback(
    (saved: SessionSnapshot, signedIn: SignedInIdentity | null): User | null => {
      try {
        hydrate(queryClient, saved.queries);
      } catch {
        // A snapshot that can't be loaded is no use on any later launch either.
        persister.clear();
        return null;
      }
      setIdentity(signedIn ?? saved.identity);
      setProfileFromPhone(true);
      setUser(saved.profile);
      return saved.profile;
    },
    [queryClient, persister],
  );

  // A launch opens the session saved on this phone without asking Everglow
  // first; the effect below asks behind it. With nothing saved it waits for the
  // profile, and a session it can't ask about opens from the phone all the same.
  const loadSession = useCallback(async (): Promise<User | null> => {
    if (!isAuth0Configured()) return null;
    if (!(await hasValidSession())) {
      // Nobody is signed in: whatever is saved is someone's who left, and
      // must not be there for the next person who opens the app.
      persister.clear();
      forgetSignedIn();
      // The first screen doesn't wait for these.
      setTimeout(clearSavedFiles, 0);
      return null;
    }
    const identityAnswer = getSignedInIdentity();
    const knownSoon = await resolveWithin(identityAnswer, IDENTITY_WAIT_MS);
    // Null is Auth0 refusing the renewal: ask Everglow first.
    if (knownSoon !== null) {
      const saved = savedSessionOf(knownSoon);
      if (saved && opensWithoutAsking(saved)) {
        const profile = openSavedSession(saved, knownSoon ?? null);
        if (profile) return profile;
      }
    }
    const signedIn = await identityAnswer;
    setIdentity(signedIn ?? null);
    try {
      const profile = await refreshProfile();
      // The renewal that failed for the identity went through for the profile.
      if (profile && signedIn === undefined) setIdentity((await getSignedInIdentity()) ?? null);
      return profile;
    } catch (err) {
      // Offline, Auth0 may not say who is signed in; the session on this phone
      // is still theirs, and so is what it saved.
      const saved = opensUnconfirmed(err, signedIn) ? savedSessionOf(signedIn) : null;
      const profile = saved && openSavedSession(saved, signedIn ?? null);
      if (!profile) throw err;
      return profile;
    }
  }, [openSavedSession, refreshProfile, persister]);

  useEffect(() => {
    const bootstrap = async () => {
      try {
        await loadSession();
      } catch (err) {
        if (isApiError(err)) {
          // Keep the session; the page over the app tries again.
          setPendingStep(pendingAfter(loadSession, err));
        } else {
          console.error("Auth bootstrap error:", err);
          setUser(null);
        }
      } finally {
        setIsLoading(false);
        setIsInitialized(true);
      }
    };
    void bootstrap();
  }, [loadSession]);

  // What opened was someone else's, left behind by a sign-out that couldn't
  // delete it. All of it goes at once, and the person signed in starts over.
  const startOver = useCallback(async () => {
    clearAccount("sessionLeft");
    try {
      routeForUser(await loadSession());
    } catch (err) {
      setPendingStep(pendingAfter(loadSession, err));
    }
  }, [clearAccount, routeForUser, loadSession]);

  // A profile from this phone is loaded again once Everglow answers: at once,
  // on reconnect, on return to the app, and every half minute meanwhile, since
  // an API that was down comes back without the phone's network changing.
  const openedSub = identity?.sub;
  useEffect(() => {
    if (!profileFromPhone) return;
    let reloading = false;
    // Set once the account is cleared, so an answer arriving after a sign-out can't bring it back.
    let stopped = false;
    const reload = async () => {
      if (reloading || !onlineManager.isOnline()) return;
      reloading = true;
      try {
        const signedIn = await getSignedInIdentity();
        if (stopped || signedOutRef.current) return;
        if (signedIn && openedSub && signedIn.sub !== openedSub) return void startOver();
        const profile = await authService.getUserProfile();
        if (stopped || signedOutRef.current) return;
        // A refusal: the saved profile stands and a later try asks again. A
        // session that really ended comes through the 401 handler.
        if (!profile) return;
        if (profile.id !== userRef.current?.id) return void startOver();
        const wasSuspended = !!userRef.current.suspendedAt;
        setUser(profile);
        if (signedIn) setIdentity(signedIn);
        setProfileFromPhone(false);
        // Home is already open; only a change of standing moves the person on.
        if (profile.suspendedAt) openSuspended(profile);
        else if (!profile.isOnboarded || wasSuspended) routeForUser(profile);
      } catch {
        // Still out of reach, or an error (a 500): a later try asks again.
      } finally {
        reloading = false;
      }
    };
    void reload();
    const stopAsking = onReturn(() => void reload());
    const timer = setInterval(() => void reload(), PROFILE_RELOAD_INTERVAL_MS);
    return () => {
      stopped = true;
      stopAsking();
      clearInterval(timer);
    };
  }, [profileFromPhone, openedSub, routeForUser, openSuspended, startOver]);

  // A suspended account is asked about again on return, so one that was restored
  // opens without a restart. Until the answer says so, nothing on screen changes.
  const asksIfRestored = !!user?.suspendedAt && !profileFromPhone;
  useEffect(() => {
    if (!asksIfRestored) return;
    let asking = false;
    let stopped = false;
    const ask = async () => {
      if (asking || !onlineManager.isOnline()) return;
      asking = true;
      try {
        const profile = await authService.getUserProfile();
        if (stopped || signedOutRef.current || !profile || profile.suspendedAt) return;
        setUser(profile);
        routeForUser(profile);
      } catch {
        // Out of reach, or an error: the next return asks again.
      } finally {
        asking = false;
      }
    };
    const stopAsking = onReturn(() => void ask());
    return () => {
      stopped = true;
      stopAsking();
    };
  }, [asksIfRestored, routeForUser]);

  const retryConnection = useCallback(async () => {
    if (!pendingStep || retryingRef.current) return;
    retryingRef.current = true;
    retryAgainRef.current = false;
    setIsRetrying(true);
    try {
      const profile = await pendingStep.run();
      // Still signed in, but Everglow refused: stay, so it can be tried again.
      if (!profile && !sessionEndedRef.current && (await hasValidSession())) return;
      setPendingStep(null);
      if (profile) routeForUser(profile);
    } catch (err) {
      setPendingStep(isApiError(err) ? pendingAfter(pendingStep.run, err) : null);
    } finally {
      retryingRef.current = false;
      setIsRetrying(false);
    }
  }, [pendingStep, routeForUser]);

  // It goes on by itself when the phone reconnects and when the app comes to the front.
  useEffect(() => {
    if (!pendingStep) {
      retryAgainRef.current = false;
      return;
    }
    const retry = () => {
      if (!onlineManager.isOnline()) return;
      if (retryingRef.current) retryAgainRef.current = true;
      else void retryConnection();
    };
    // Runs again when a retry ends, which is when the one asked for meanwhile gets its turn.
    if (!isRetrying && retryAgainRef.current) retry();
    return onReturn(retry);
  }, [pendingStep, isRetrying, retryConnection]);

  // The way out when the login can't be checked, or Everglow fails, again and again. Ends like a 401,
  // so unfinished uploads wait for the same person, unlike after signing out.
  const signInAgain = useCallback(() => {
    const switching = pendingStep?.reason === "problem";
    // Until someone has signed in, the login page then shows, whoever the browser remembers.
    if (switching) askForLoginPage();
    setPendingStep(null);
    void handleSessionExpired(undefined, false, switching ? "switchingAccount" : "sessionLeft");
  }, [pendingStep, handleSessionExpired]);

  const authenticate = useCallback(
    async (options?: { signup?: boolean }) => {
      if (!isAuth0Configured()) {
        const message = i18n.t("auth.notConfigured", { ns: "common" });
        setError(message);
        throw new Error(message);
      }

      try {
        setIsLoading(true);
        setError(null);
        signedOutRef.current = false;
        sessionEndedRef.current = false;
        // A new sign-in starts from nothing saved, in case an earlier account's snapshot outlived it.
        persister.clear();
        const signedIn = await loginWithUniversalLogin({ ...options, freshLogin: asksForLoginPage() });
        noteSignedIn(signedIn.sub);
        setIdentity(signedIn);
        // Whoever was signed in before is gone, even if the new profile can't load.
        setUser(null);
        let profile: User | null;
        try {
          profile = await refreshProfile();
        } catch (err) {
          if (isApiError(err)) {
            setPendingStep(pendingAfter(refreshProfile, err));
            return;
          }
          throw err;
        }
        if (!profile && sessionEndedRef.current) return;
        // Signed in, but Everglow refused: say so instead of showing the welcome again.
        if (!profile) throw new Error(i18n.t("error.generic", { ns: "common" }));
        routeForUser(profile);
      } catch (err: any) {
        if (isUserCancellation(err)) {
          return;
        }
        console.error("Sign-in error:", describeSignInFailure(err));
        const message = signInFailureMessage(err);
        setError(message);
        throw new Error(message);
      } finally {
        setIsLoading(false);
      }
    },
    [refreshProfile, routeForUser, persister],
  );

  const login = useCallback(() => authenticate(), [authenticate]);
  const signup = useCallback(() => authenticate({ signup: true }), [authenticate]);

  const completeOnboarding = useCallback(async (data: OnboardingData) => {
    try {
      setIsLoading(true);
      setError(null);
      const profile = await authService.completeOnboarding(data);
      // The caller goes on to the rest of onboarding (the photo step).
      setUser(profile);
    } catch (err: any) {
      const message = err?.message || i18n.t("auth.onboardingFailed", { ns: "common" });
      setError(message);
      // Keep the API error so the caller can read its code (USERNAME_TAKEN).
      throw err instanceof Error ? err : new Error(message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const logout = useCallback(
    async (to: SignedOutRoute = LOGIN_ROUTE, reason: SignOutReason = "signedOut") => {
      signedOutRef.current = true;
      try {
        setIsLoading(true);
        try {
          // While the token still works: stop this phone's pushes for the account, for example.
          await runBeforeSignOut({ reason });
        } catch (err) {
          // Never in the way of revoking the session below.
          console.error("Before sign-out error:", err);
        }
        await logoutFromAuth0();
      } catch (err) {
        console.error("Logout error:", err);
      } finally {
        clearAccount("signedOut");
        setIsLoading(false);
        router.replace(to);
      }
    },
    [clearAccount],
  );

  // A slow answer, such as a profile photo's, can arrive after its account signed out.
  const updateUser = useCallback(
    (updatedUser: User) => setUser((current) => (current?.id === updatedUser.id ? updatedUser : current)),
    [],
  );
  const clearError = useCallback(() => setError(null), []);

  const value: AuthContextType = {
    user,
    identity,
    isLoading,
    isAuthenticated: !!user,
    isOnboarded: !!user?.isOnboarded,
    isSuspended: !!user?.suspendedAt,
    login,
    signup,
    logout,
    endExpiredSession,
    completeOnboarding,
    refreshProfile,
    updateUser,
    error,
    clearError,
  };

  return (
    <AuthContext.Provider value={value}>
      {isInitialized ? children : null}
      <LaunchCurtain ready={isInitialized} />
      {pendingStep ? (
        <View className="absolute inset-0">
          <CantConnectScreen
            onRetry={() => void retryConnection()}
            isRetrying={isRetrying}
            reason={pendingStep.reason}
            onSignIn={signInAgain}
          />
        </View>
      ) : null}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
