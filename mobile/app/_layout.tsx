import { NavigationBar } from "expo-navigation-bar";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { ErrorBoundary, ScreenErrorBoundary } from "@/components/route-error-boundary";
import { RequiredUpdate } from "@/components/required-update";
import { AuthProvider, useAuth } from "@/context/auth-context";
import { I18nProvider } from "@/providers/i18n-provider";
import { QueryProvider } from "@/providers/query-provider";
import { CachedPhotosProvider } from "@/features/events/providers/cached-photos-provider";
import { UploadQueueProvider } from "@/features/events/providers/upload-queue-provider";
import { NotificationsProvider } from "@/features/notifications/providers/notifications-provider";
import { limitImageCaches } from "@/lib/image-cache";
import { AppThemeProvider } from "@/theme/provider";
import "./global.css";

// The native splash stays up until the launch screen, which looks identical,
// has painted (components/launch-screen.tsx), so the hand-off has no gap.
void SplashScreen.preventAutoHideAsync();

// Before the first picture loads.
limitImageCaches();

// A screen that throws while rendering stays on this placeholder, and the stack
// stays up. A throw in this layout (providers, navigator) has no stack left.
export const unstable_settings = {
  screenErrorBoundary: ScreenErrorBoundary,
};

export { ErrorBoundary };

const RootLayout = () => (
  <I18nProvider>
    {/* Above AuthProvider, which clears the cache whenever the account signs out. */}
    <QueryProvider>
      <AuthProvider>
        <UploadQueueProvider />
        <CachedPhotosProvider />
        <AppThemeProvider>
          <NotificationsProvider />
          {/* Before the screens: the last one mounted wins, and paper asks for a dark one. */}
          <StatusBar style="light" />
          <NavigationBar style="light" />
          <RootNavigator />
        </AppThemeProvider>
      </AuthProvider>
      {/* Outside AuthProvider, which shows nothing else while the session is checked. */}
      <RequiredUpdate />
    </QueryProvider>
  </I18nProvider>
);

export default RootLayout;

/** An invite, and an event they were already in, come up softly. How long is up to Android itself. */
const SOFT = { animation: "fade", animationDuration: 250 } as const;

const RootNavigator = () => {
  const { isAuthenticated, isOnboarded, isSuspended } = useAuth();

  return (
    // Every screen draws its own top bar.
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      {/* The first screen after launch fades in; a redirect would otherwise slide it in like a push. */}
      <Stack.Screen name="login" options={{ animation: "fade" }} />
      <Stack.Screen name="onboarding" options={{ animation: "fade" }} />
      {/* Shown once the account is gone and its session cleared. */}
      <Stack.Screen name="account-deleted" options={{ animation: "fade", gestureEnabled: false }} />
      {/* An invite opens here signed out too, with the two ways in. */}
      <Stack.Screen name="join/[token]" options={SOFT} />
      <Stack.Protected guard={__DEV__}>
        <Stack.Screen name="design-kit" />
      </Stack.Protected>
      {/* A suspended account can still delete itself. */}
      <Stack.Protected guard={isAuthenticated}>
        <Stack.Screen name="delete-account" />
      </Stack.Protected>
      <Stack.Protected guard={isAuthenticated && isSuspended}>
        <Stack.Screen name="account-suspended" options={{ animation: "fade" }} />
      </Stack.Protected>
      <Stack.Protected guard={isAuthenticated && isOnboarded && !isSuspended}>
        <Stack.Screen name="events/index" options={{ animation: "fade" }} />
        <Stack.Screen name="account-settings" />
        <Stack.Screen name="usage" />
        <Stack.Screen name="blocked-people" />
        <Stack.Screen name="events/create" />
        {/* The scanner. The invite is above, open to everyone. */}
        <Stack.Screen name="join/index" />
        <Stack.Screen
          name="events/[id]/index"
          // From an invite to an event they are already in: there was no page to slide over.
          options={({ route }) =>
            (route.params as { arrival?: string } | undefined)?.arrival === "already" ? SOFT : {}
          }
        />
        <Stack.Screen name="events/[id]/invite" />
        <Stack.Screen name="events/[id]/uploads" />
        {/* These two rise over the event and close with their X. */}
        <Stack.Screen name="events/[id]/report" options={{ presentation: "fullScreenModal" }} />
        <Stack.Screen name="events/[id]/end-early" options={{ presentation: "fullScreenModal" }} />
        <Stack.Screen name="events/[id]/reports" />
        <Stack.Screen name="events/[id]/report-check" />
        <Stack.Screen name="events/[id]/settings" />
        <Stack.Screen name="events/[id]/people" />
      </Stack.Protected>
    </Stack>
  );
};
