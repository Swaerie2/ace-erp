import { getDb, listTeams, MANAGEMENT } from "@ace/core";
import Link from "next/link";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { currentFieldActor } from "@/lib/job-actor";
import { dayButtonClass, dayLinkClass } from "../_lib/ui";
import { HandOverForm, type HandOverTeam } from "./handover-form";

/** Owner or manager: hand this phone to a team member in field mode until midnight. */
export default async function HandOverPage() {
  const staff = await requireStaff(MANAGEMENT); // every page starts with this
  // A phone already handed over cannot hand itself over again: only a manager sign-in ends field mode.
  if (await currentFieldActor()) {
    return (
      <main className="space-y-4">
        <h1 className="font-display text-2xl font-semibold text-forest">Hand over</h1>
        <p className="text-sm text-charcoal">This phone is already handed over.</p>
        <Link href="/day" className={dayButtonClass}>
          Open the day
        </Link>
      </main>
    );
  }
  const teams = await listTeams(getDb(), await toActor(staff));
  const choices: HandOverTeam[] = teams
    .map((team) => ({
      id: team.id,
      name: team.name,
      members: team.members.map((m) => ({ id: m.id, name: m.name })),
    }))
    .filter((team) => team.members.length > 0);

  return (
    <main className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold text-forest">Hand this phone over</h1>
        <p className="mt-1 text-sm text-charcoal/80">
          The team member will see only their team&apos;s jobs for today, until midnight. You will
          be signed out on this phone (not on your other devices). To take the phone back, sign in
          on it.
        </p>
      </div>
      {choices.length === 0 ? (
        <p className="text-sm text-charcoal/70">
          No team has members yet. Add them under Jobs, Teams first.
        </p>
      ) : (
        <HandOverForm teams={choices} />
      )}
      <Link href="/day" className={dayLinkClass}>
        Back to the day
      </Link>
    </main>
  );
}
