import type { NextRequest } from "next/server";
import { guard } from "@/lib/auth/guard";
import { CONTENT_POLICY, contentPolicy } from "@/lib/content-policy";

export const proxy = async (request: NextRequest) => {
  const policy = contentPolicy(crypto.randomUUID(), { isDevelopment: process.env.NODE_ENV === "development" });
  // The page needs it to put the nonce on its scripts, the browser to hold the page to it.
  const response = await guard(request, { [CONTENT_POLICY]: policy });
  response.headers.set(CONTENT_POLICY, policy);
  return response;
};

export const config = {
  // Everything but the built scripts, styles and fonts. Don't add exceptions here: name them in the guard.
  matcher: ["/((?!_next/static/).*)"],
};
