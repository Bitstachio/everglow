import { onlineManager } from "@tanstack/react-query";
import { create, type AxiosInstance } from "axios";
import { getAccessToken, isTokenRenewalOffline } from "@/lib/auth0";
import { changeName, runApiChange } from "@/lib/api/changes";
import { createConnectionError, createSignInCheckError, toApiError } from "@/lib/api/errors";
import { env } from "@/lib/env";

const RAW_BASE_URL = env.EXPO_PUBLIC_API_URL;

let onUnauthorized: ((code: string | undefined) => void) | null = null;
let onSuspended: (() => void) | null = null;

/**
 * Called on any 401 with the API's code: UNAUTHORIZED for a refused token,
 * ACCOUNT_DELETION_IN_PROGRESS for an account whose deletion has started, or
 * ACCOUNT_DELETED once it has finished.
 */
export const setUnauthorizedHandler = (handler: ((code: string | undefined) => void) | null): void => {
  onUnauthorized = handler;
};

/** Called when a request answers 403 ACCOUNT_SUSPENDED (wired from auth context). */
export const setSuspendedHandler = (handler: (() => void) | null): void => {
  onSuspended = handler;
};

export const createAxiosInstance = (): AxiosInstance => {
  const instance = create({
    headers: {
      "Content-Type": "application/json",
    },
    timeout: 10000,
  });

  /** Changes on their way, and how to tell that each is over: answered or not, it may have been made. */
  const sent = new WeakMap<object, () => void>();
  const changeOver = (config: object | undefined) => config && sent.get(config)?.();

  instance.interceptors.request.use(
    async (config) => {
      let accessToken: string | null;
      try {
        accessToken = await getAccessToken();
      } catch (error) {
        // The token is due for renewal and can't be: fail like any request that got no answer.
        throw isTokenRenewalOffline(error) ? createConnectionError(error) : createSignInCheckError(error);
      }
      if (accessToken) {
        config.headers.Authorization = `Bearer ${accessToken}`;
      }
      const change = changeName(config);
      if (change) {
        // The phone can be back online before we hear of it, and a change sent then may work. Not
        // sending it is what makes "it never reached the API" certain (`mayHaveReachedApi`).
        if (!onlineManager.isOnline()) throw createConnectionError(new Error("Offline"));
        sent.set(config, runApiChange(change));
      }
      return config;
    },
    (error) => Promise.reject(error),
  );

  instance.interceptors.response.use(
    (response) => {
      changeOver(response.config);
      return response;
    },
    async (error) => {
      changeOver(error.config);
      const apiError = toApiError(error);
      if (error.response?.status === 401) {
        onUnauthorized?.(apiError.code);
      } else if (apiError.code === "ACCOUNT_SUSPENDED") {
        onSuspended?.();
      }
      return Promise.reject(apiError);
    },
  );

  return instance;
};

/** Host-only base URL; Hey API SDK paths already include `/api/v2`. */
export const API_HOST_URL = RAW_BASE_URL.replace(/\/+$/, "");
