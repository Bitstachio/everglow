import { MutationObserver, onlineManager } from "@tanstack/react-query";
import { makeQueryClient } from "./client";

afterEach(() => onlineManager.setOnline(true));

test("offline, a write fails at once and is not sent when the network returns", async () => {
  const client = makeQueryClient();
  client.mount();
  const send = jest.fn().mockRejectedValue(new Error("Network Error"));
  const write = new MutationObserver<void, Error, void>(client, { mutationFn: send });
  onlineManager.setOnline(false);

  write.mutate().catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(write.getCurrentResult().status).toBe("error");

  onlineManager.setOnline(true);
  await client.resumePausedMutations();
  expect(send).toHaveBeenCalledTimes(1);
  client.unmount();
});
