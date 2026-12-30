import "server-only";
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/lib/env";

/** What secret scanners look for: `.gitleaks.toml` at the root of the repo has the same pattern. */
const PREFIX = "everglow_agent_";

const KEY = new RegExp(`^${PREFIX}([0-9a-f]{40})([0-9a-f]{24})$`);

/** Each comes from the secret for sessions, with a label of its own, so none says anything about another. */
const secretFor = (label: string) => new Uint8Array(hkdfSync("sha256", getEnv().AUTH0_SECRET, "", label, 32));

/** The end of a key, which only this dashboard can work out from its start. */
const proofOf = (random: string) =>
  createHmac("sha256", secretFor("everglow agent key")).update(random).digest("hex").slice(0, 24);

const toKey = (random: string) => `${PREFIX}${random}${proofOf(random)}`;

/** 160 random bits. Nobody guesses that, so a plain hash is enough to store and there is no salt to look up. */
export const makeAgentKey = () => toKey(randomBytes(20).toString("hex"));

/**
 * The same key each time this person sends the same form, so that a lost answer never leaves a key behind that nobody
 * has. It can't be worked out from the database: the request key isn't stored, and the secret isn't there either.
 */
export const agentKeyFor = (personId: string, requestKey: string) =>
  toKey(
    createHmac("sha256", secretFor("everglow agent key from a form"))
      .update(`${personId}:${requestKey}`)
      .digest("hex")
      .slice(0, 40),
  );

/**
 * Whether this dashboard made it, without asking the database: otherwise anyone could keep that awake with made-up keys.
 * It says nothing about whether the key still works.
 */
export const isAgentKey = (text: string) => {
  const [, random, proof] = KEY.exec(text) ?? [];
  return (
    random !== undefined && proof !== undefined && timingSafeEqual(Buffer.from(proof), Buffer.from(proofOf(random)))
  );
};

export const hashAgentKey = (key: string) => createHash("sha256").update(key).digest("hex");
