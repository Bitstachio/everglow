import { QueryClient } from "@tanstack/react-query";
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

export const makeQueryClient = () =>
  new QueryClient({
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
