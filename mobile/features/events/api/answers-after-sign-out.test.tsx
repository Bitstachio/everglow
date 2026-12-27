import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
import { useUpdateProfileMutation } from "@/features/profile/api/mutations";
import { makeQueryClient } from "@/lib/query/client";
import { buildEvent } from "../testing/fixtures";
import { useCreateEventMutation, useJoinEventMutation, useUpdateEventMutation } from "./mutations";

const mockAnswer = jest.fn();
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerCreate: () => mockAnswer(),
  eventsControllerJoin: () => mockAnswer(),
  eventsControllerUpdate: () => mockAnswer(),
  usersControllerUpdateMe: () => mockAnswer(),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: "user-1" }, updateUser: jest.fn() }) }));

const event = buildEvent();
const { title, date } = event;
const cases = {
  "creating an event": { useSave: useCreateEventMutation, body: { title, date }, answer: event },
  "joining an event": { useSave: useJoinEventMutation, body: { invitationUrl: "token" }, answer: event },
  "changing an event": { useSave: () => useUpdateEventMutation(event.id), body: { title }, answer: event },
  "changing the profile": { useSave: useUpdateProfileMutation, body: { name: "Ada" }, answer: { id: "user-1" } },
};

describe.each(Object.entries(cases))("%s", (_name, { useSave, body, answer }) => {
  /** Sends it, and hands back the client, what answers it, and what the sender gets. */
  const send = async () => {
    const request = Promise.withResolvers<unknown>();
    mockAnswer.mockReset().mockReturnValue(request.promise);
    const client = makeQueryClient();
    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = await renderHook(() => useSave(), { wrapper });
    const save = result.current.mutateAsync as (body: unknown) => Promise<unknown>;
    let sent!: Promise<unknown>;
    await act(async () => void (sent = save(body)));
    const stored = () =>
      client
        .getQueryCache()
        .getAll()
        .filter(({ state }) => state.data !== undefined).length;
    return { client, sent, stored, reply: () => act(async () => request.resolve({ data: { data: answer } })) };
  };

  test("the answer is stored while signed in", async () => {
    const { stored, reply } = await send();
    await reply();
    expect(stored()).toBe(1);
  });

  test("nothing is stored when the answer arrives after signing out", async () => {
    const { client, sent, stored, reply } = await send();
    // As signing out does.
    client.clear();
    await reply();
    expect(stored()).toBe(0);
    // Whoever sent it still hears that it worked.
    await expect(sent).resolves.toEqual(answer);
  });
});
