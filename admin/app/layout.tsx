import type { Metadata } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import icon from "@/components/shell/icon.svg";
import { LostAnswerProvider } from "@/components/ui/lost-answer";
import { ToastProvider } from "@/components/ui/toast";
import { readTheme, THEME_COOKIE, themeAttribute } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Everglow Admin", template: "%s · Everglow Admin" },
  // A built file and not app/icon.svg, which would be a page of its own and send whoever isn't signed in to sign in.
  icons: { icon: { url: icon.src, type: "image/svg+xml" } },
};

/** The server puts the chosen theme in the page, so the first thing anyone sees already has the right colors. */
const RootLayout = async ({ children }: { children: ReactNode }) => {
  const theme = readTheme((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <html lang="en" data-theme={themeAttribute(theme)} className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="text-sm antialiased">
        <ToastProvider>
          <LostAnswerProvider>{children}</LostAnswerProvider>
        </ToastProvider>
      </body>
    </html>
  );
};

export default RootLayout;
