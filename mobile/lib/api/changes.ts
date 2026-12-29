/**
 * Told of every request that asks the API to change something when it is sent.
 * What it returns runs when that request is over, with or without an answer,
 * since it may have worked all the same. One the phone had no network for was
 * never sent. The API client runs this (`axios-instance.ts`), so no action has
 * to remember to.
 *
 * A request reads as its method and path, such as "delete /photos/123".
 */
type ChangeHandler = (request: string) => () => void;

const handlers = new Set<ChangeHandler>();

export const onApiChange = (handler: ChangeHandler) => {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
};

/** Tells of a request that is sent now. Returns how to tell that it is over. */
export const runApiChange = (request: string) => {
  const over = [...handlers].map((handler) => handler(request));
  return () => over.forEach((tell) => tell());
};

/** What `onApiChange` calls a request, or null for one that only reads. */
export const changeName = ({ method = "get", url = "" }: { method?: string; url?: string }) => {
  const verb = method.toLowerCase();
  if (verb === "get" || verb === "head") return null;
  return `${verb} ${url.split("?")[0]!.replace(/^.*\/api\/v2(?=\/)/, "")}`;
};
