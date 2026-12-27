import type { ReactNode } from "react";

type MessageCardProps = { title: string; description: ReactNode; children: ReactNode };

/** A whole page with one thing to say: signing in, being refused, something failing. */
export const MessageCard = ({ title, description, children }: MessageCardProps) => (
  <main className="flex min-h-screen items-center justify-center bg-background-subtle p-6">
    <div className="flex w-full max-w-100 flex-col gap-5 rounded-card bg-background p-8 shadow-card">
      <p className="font-semibold tracking-[-0.02em]">Everglow Admin</p>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-[-0.04em]">{title}</h1>
        <p className="text-pretty wrap-break-word text-gray-900">{description}</p>
      </div>
      {children}
    </div>
  </main>
);
