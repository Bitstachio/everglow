import { I18nProvider } from "@/providers/i18n-provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen } from "@testing-library/react-native";
import { router, Stack, usePathname, type Href } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import type { ComponentType } from "react";
import { Text } from "react-native";

const Path = () => <Text testID="path">{usePathname()}</Text>;

/**
 * Renders screens on the real router, for tests about what ends up in front
 * after leaving a screen or opening another over it. Mock
 * `react-native-safe-area-context` with the library's own Jest mock: the
 * router reads the insets through its context.
 */
export const renderRoutes = async (routes: Record<string, ComponentType>, initialUrl: string) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  const Layout = () => (
    <I18nProvider>
      <QueryClientProvider client={client}>
        <Stack screenOptions={{ headerShown: false }} />
        <Path />
      </QueryClientProvider>
    </I18nProvider>
  );
  await renderRouter({ _layout: Layout, ...routes }, { initialUrl });
  // renderRouter turns fake timers on; React Query needs the real ones. An answer that is already
  // waiting on a fake one would never arrive, and the page would load forever.
  await act(async () => jest.runOnlyPendingTimers());
  jest.useRealTimers();
};

/** The path of the screen in front. */
export const pathInFront = () => screen.getByTestId("path").props.children as string;

/** Gives finished requests and the navigation they lead to time to land. */
export const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

/** Opens a screen over the one in front, as a link or a notification does. */
export const openOver = async (href: Href) => {
  await act(async () => router.push(href));
  await settle();
};

export const goBack = async () => {
  await act(async () => router.back());
  await settle();
};
