import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
import { createApiError } from "@/lib/api/errors";
import { profileKeys } from "./keys";
import { useUnblockMutation } from "./mutations";

const mockUnblock = jest.fn();
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({}) }));
jest.mock("@/lib/api/generated", () => ({
  blocksControllerUnblock: (...args: unknown[]) => mockUnblock(...args),
}));
jest.mock("@/lib/api/generated/@tanstack/react-query.gen", () => ({
  blocksControllerListQueryKey: () => [{ _id: "blocksControllerList" }],
}));

const setup = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
};

describe("a failed unblock", () => {
  const person = (name: string) => ({ userId: name, name, username: name });
  const [ada, ben, cleo] = ["ada", "ben", "cleo"].map(person);

  /** Unblocks Ada, then Ben, and hands back what makes each of them fail. */
  const unblockTwo = async () => {
    const answers = [Promise.withResolvers<never>(), Promise.withResolvers<never>()];
    for (const { promise } of answers) mockUnblock.mockReturnValueOnce(promise);
    const { client, wrapper } = setup();
    client.setQueryData(profileKeys.blocks(), [ada, ben, cleo]);
    const { result } = await renderHook(() => useUnblockMutation(), { wrapper });
    for (const { userId } of [ada, ben]) {
      await act(async () => void result.current.mutateAsync(userId).catch(() => undefined));
    }
    expect(client.getQueryData(profileKeys.blocks())).toEqual([cleo]);
    const fail = (index: number) => act(async () => answers[index].reject(createApiError("down", { status: 500 })));
    return { client, fail };
  };

  test.each([
    ["in the order they were sent", [0, 1]],
    ["the other way round", [1, 0]],
  ])("puts each person back in their place when two fail %s", async (_case, order) => {
    const { client, fail } = await unblockTwo();
    for (const index of order) await fail(index);
    expect(client.getQueryData(profileKeys.blocks())).toEqual([ada, ben, cleo]);
  });

  test("does nothing when the list is no longer loaded", async () => {
    const { client, fail } = await unblockTwo();
    client.removeQueries({ queryKey: profileKeys.blocks() });
    await fail(0);
    expect(client.getQueryData(profileKeys.blocks())).toBeUndefined();
  });
});
