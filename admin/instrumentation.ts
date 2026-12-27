import { readEnv } from "@/lib/env";

/** Runs once when the server starts, before it takes a request. */
export const register = () => {
  readEnv(process.env);
};
