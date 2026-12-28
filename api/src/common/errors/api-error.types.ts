export type ApiErrorDefinition = {
  status: number;
  message: string | ((params: never) => string);
  /**
   * What the log gets instead of `message`. Required when the message names a
   * person: names and usernames never go to the logs (docs/logging-conventions.md).
   */
  logMessage?: string;
};
