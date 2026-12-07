import type { Metadata } from "next";
import { DayQueuesProvider } from "./day-queues";

export const metadata: Metadata = {
  title: "My day",
};

// The phone screens for a team's day. Deliberately without the staff header and its links: a phone handed
// over to a team member must see nothing of the rest of the staff app. This layout is NOT the security
// check: every day page, action and /api/day route works out who is asking itself (lib/job-actor.ts).
export default function DayLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <div className="mx-auto w-full max-w-xl px-4 py-5">
        <p className="text-xs font-semibold tracking-[0.18em] text-ochre uppercase">
          ACE Garden Services
        </p>
        {/* Photo uploads live here, so they carry on while moving between the day's pages. */}
        <DayQueuesProvider>
          <div className="mt-3">{children}</div>
        </DayQueuesProvider>
      </div>
    </div>
  );
}
