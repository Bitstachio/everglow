import { type NextRequest, NextResponse } from "next/server";
import { readTheme, themeCookie } from "@/lib/theme";

/**
 * Remembers the theme. A route and not a server action, because Next.js loads the page again after an action that sets
 * a cookie, and Everglow logs who was shown what. And not a script, because Safari forgets a script's cookies after a
 * week.
 */
export const POST = async (request: NextRequest) => {
  const theme = await request.text();
  if (readTheme(theme) !== theme) return new NextResponse(null, { status: 400 });

  const response = new NextResponse(null, { status: 204 });
  response.cookies.set(themeCookie(theme, request.nextUrl.protocol === "https:"));
  return response;
};
