import { config } from "zod/v4/core";

// Zod makes faster code with eval when a browser lets it, and finds out by trying. The content security policy doesn't,
// and would report each try. Next.js runs this file before any other of ours, so it is set before a schema is made.
config({ jitless: true });
