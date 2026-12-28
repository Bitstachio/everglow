import { MutationCache, QueryClient } from "@tanstack/react-query";
import { readRetryDelay, shouldRetryRead } from "./retry";

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: {
      /**
       * Keep this query's last answer on the phone for the next launch
       * (`lib/query/session-persister.ts`). Only for what Home needs to open;
       * never for anything with long-lived links or another account's data.
       */
      persist?: boolean;
    };
  }
}

/**
 * Signing out clears the client, and with it every change still on its way. An
 * answer to one of those isn't stored any more; whoever sent it still gets it.
 */
const makeMutationCache = () => {
  const cache: MutationCache = new MutationCache({
    onSuccess: (_data, _variables, _context, mutation) => {
      if (cache.getAll().some(({ mutationId }) => mutationId === mutation.mutationId)) return;
      mutation.setOptions({ ...mutation.options, onSuccess: undefined });
    },
  });
  return cache;
};

export const makeQueryClient = () =>
  new QueryClient({
    mutationCache: makeMutationCache(),
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        gcTime: 5 * 60_000,
        retry: shouldRetryRead,
        retryDelay: readRetryDelay,
        refetchOnWindowFocus: true,
      },
      mutations: {
        retry: false,
        // Offline a write fails at once. Paused, it would spin until the network
        // returned and then run, even if the person had given up and left.
        networkMode: "always",
      },
    },
  });
