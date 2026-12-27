import { eventsKeys } from "@/features/events/api/keys";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
import { useResolveReportMutation } from "./mutations";

const mockResolve = jest.fn();
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  reportsControllerResolveReport: (...args: unknown[]) => mockResolve(...args),
}));

test("a decision that removes someone loads the event's people and its removed people again", async () => {
  mockResolve.mockResolvedValue({ data: { data: {} } });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });
  const keys = [eventsKeys.participants("event-1"), eventsKeys.removed("event-1")];
  for (const key of keys) client.setQueryData(key, []);
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = await renderHook(() => useResolveReportMutation(), { wrapper });

  await act(async () => {
    await result.current.mutateAsync({ eventId: "event-1", reportId: "report-1", action: "REMOVE_MEMBER" });
  });

  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  client.clear();
});
