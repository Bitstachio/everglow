/** The agents someone can connect. A fixed list, so that nobody gives one the name of a person. */
export const agentNames = { CLAUDE: "Claude", CURSOR: "Cursor", OTHER: "Agent" } as const;

export type AgentName = keyof typeof agentNames;

/**
 * How long an agent keeps working after the Everglow API last let its person in. The API can only be asked with that
 * person's own sign-in, so this is the longest someone who left could still have an agent here. It covers a weekend.
 */
export const CONFIRMATION_HOURS = 72;

/** For one connection, whatever the changes are. A runaway agent stops here. */
export const CHANGES_PER_HOUR = 60;

/** How long a key can last. */
export const KEY_DAYS = [30, 90] as const;
