import { onlineManager } from "@tanstack/react-query";
import { create, type AxiosInstance } from "axios";
import { getAccessToken, isTokenRenewalOffline } from "@/lib/auth0";
import { createConnectionError, createSignInCheckError, toApiError, type StartedOffline } from "@/lib/api/errors";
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
      (config as StartedOffline).startedOffline = !onlineManager.isOnline();
      return config;
    },
    (error) => Promise.reject(error),
  );

  instance.interceptors.response.use(
    (response) => response,
    async (error) => {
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
