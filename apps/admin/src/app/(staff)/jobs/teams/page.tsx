import {
  getDb,
  listLinkableStaff,
  listOpenFieldSessions,
  listTeams,
  MANAGEMENT,
  type TeamListItem,
} from "@ace/core";
import Link from "next/link";
import { dangerButtonClass, secondaryButtonClass } from "@/components/form";
import { Notice, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { formatDateTime } from "@/lib/format";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../invoices/pending-button";
import { archiveMemberAction, archiveTeamAction, endHandOverAction } from "../actions";
import { jobNotice } from "../notices";
import { backLinkClass, cardClass, summaryClass } from "../ui";
import { MemberForm, TeamForm, type StaffOption } from "./team-forms";

type Param = string | string[] | undefined;

const DONE: Record<string, NoticeText> = {
  "team-added": { text: "Team added.", ok: true },
  "team-saved": { text: "Team name saved.", ok: true },
  "team-archived": { text: "Team archived.", ok: true },
  "member-added": { text: "Member added.", ok: true },
  "member-saved": { text: "Member saved.", ok: true },
  "member-archived": { text: "Member archived.", ok: true },
  "hand-over-ended": { text: "Hand-over ended. That phone can no longer open the day.", ok: true },
};

function TeamCard({
  team,
  staff,
  staffNames,
}: {
  team: TeamListItem;
  staff: StaffOption[];
  staffNames: Map<string, string>;
}) {
  return (
    <li className={`${cardClass} space-y-4`}>
      <h3 className="break-words font-display text-lg font-semibold text-forest">{team.name}</h3>
      {team.members.length === 0 ? (
        <p className="text-sm text-charcoal/60">No members yet.</p>
      ) : (
        <ul className="divide-y divide-charcoal/10 rounded-xl ring-1 ring-charcoal/10">
          {team.members.map((member) => (
            <li key={member.id} className="space-y-1 py-2">
              <div className="px-4">
                <p className="break-words font-semibold text-charcoal">{member.name}</p>
                <p className="text-xs text-charcoal/60">
                  {member.staffUserId
                    ? `Signs in as ${staffNames.get(member.staffUserId) ?? "a staff account that is switched off"}`
                    : "Does not sign in"}
                </p>
              </div>
              <details>
                <summary className={summaryClass}>
                  Edit<span className="sr-only">: {member.name}</span>
                </summary>
                <div className="px-4 pb-3">
                  <MemberForm
                    teamId={team.id}
                    member={{ id: member.id, name: member.name, staffUserId: member.staffUserId }}
                    staff={staff}
                  />
                </div>
              </details>
              <details>
                <summary className={summaryClass}>
                  Archive<span className="sr-only">: {member.name}</span>
                </summary>
                <form action={archiveMemberAction} className="space-y-2 px-4 pb-3">
                  <p className="text-sm text-charcoal/70">
                    A phone still handed over to this person stops working at once.
                  </p>
                  <input type="hidden" name="memberId" value={member.id} />
                  <input type="hidden" name="confirm" value="yes" />
                  <PendingButton
                    label="Yes, archive this member"
                    pendingLabel="Archiving…"
                    className={dangerButtonClass}
                  />
                </form>
              </details>
            </li>
          ))}
        </ul>
      )}
      <div className="divide-y divide-charcoal/10 rounded-xl ring-1 ring-charcoal/10">
        <details>
          <summary className={summaryClass}>
            Add a member<span className="sr-only"> to {team.name}</span>
          </summary>
          <div className="px-4 pb-3">
            <MemberForm teamId={team.id} staff={staff} />
          </div>
        </details>
        <details>
          <summary className={summaryClass}>
            Rename<span className="sr-only"> {team.name}</span>
          </summary>
          <div className="px-4 pb-3">
            <TeamForm team={{ id: team.id, name: team.name }} />
          </div>
        </details>
        <details>
          <summary className={summaryClass}>
            Archive team<span className="sr-only">: {team.name}</span>
          </summary>
          <form action={archiveTeamAction} className="space-y-2 px-4 pb-3">
            <p className="text-sm text-charcoal/70">
              A team with a running round, a visit from today on or a phone handed over cannot be
              archived. Move that work to another team first.
            </p>
            <input type="hidden" name="teamId" value={team.id} />
            <input type="hidden" name="confirm" value="yes" />
            <PendingButton
              label="Yes, archive this team"
              pendingLabel="Archiving…"
              className={dangerButtonClass}
            />
          </form>
        </details>
      </div>
    </li>
  );
}

export default async function TeamsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: Param; archived?: Param }>;
}) {
  const staff = await requireStaff(MANAGEMENT); // every page starts with this
  const sp = await searchParams;
  const actor = await toActor(staff);
  const db = getDb();
  const showArchived = first(sp.archived) === "1";
  const active = await listTeams(db, actor);
  // Asked for separately: with archived teams included, the list also holds archived members.
  const archived = showArchived
    ? (await listTeams(db, actor, { includeArchived: true })).filter((t) => t.archivedAt)
    : [];
  const linkable = await listLinkableStaff(db, actor);
  const staffOptions = linkable.map((s) => ({ value: s.id, label: s.name }));
  const staffNames = new Map(linkable.map((s) => [s.id, s.name]));
  const sessions = await listOpenFieldSessions(db, actor);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/jobs" className={backLinkClass}>
        ← Jobs
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">Teams</h1>
      <Notice notice={jobNotice(first(sp.notice), DONE)} />

      <section aria-labelledby="handovers-heading" className="space-y-3">
        <h2 id="handovers-heading" className="font-display text-lg font-semibold text-forest">
          Open hand-overs
        </h2>
        {sessions.length === 0 ? (
          <p className="text-sm text-charcoal/60">No phone is handed over right now.</p>
        ) : (
          <ul className="divide-y divide-charcoal/10 rounded-2xl bg-white/70 ring-1 ring-charcoal/10">
            {sessions.map((session) => (
              <li
                key={session.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="break-words font-semibold text-charcoal">
                    {session.memberName}, {session.teamName}
                  </p>
                  <p className="text-xs text-charcoal/60">
                    Handed over {formatDateTime(session.createdAt)}, ends{" "}
                    {formatDateTime(session.expiresAt)}
                  </p>
                </div>
                <form action={endHandOverAction}>
                  <input type="hidden" name="sessionId" value={session.id} />
                  <input type="hidden" name="confirm" value="yes" />
                  <PendingButton
                    label="End hand-over"
                    pendingLabel="Ending…"
                    className={secondaryButtonClass}
                  />
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="teams-heading" className="space-y-3">
        <h2 id="teams-heading" className="font-display text-lg font-semibold text-forest">
          Teams
        </h2>
        {active.length === 0 ? <p className="text-sm text-charcoal/60">No teams yet.</p> : null}
        <ul className="space-y-4">
          {active.map((team) => (
            <TeamCard key={team.id} team={team} staff={staffOptions} staffNames={staffNames} />
          ))}
        </ul>
        <div className={cardClass}>
          <h3 className="mb-3 font-display text-base font-semibold text-forest">Add a team</h3>
          <TeamForm />
        </div>
      </section>

      <section aria-labelledby="archived-heading" className="space-y-3">
        <h2 id="archived-heading" className="font-display text-lg font-semibold text-forest">
          Archived teams
        </h2>
        {showArchived ? (
          <>
            {archived.length === 0 ? (
              <p className="text-sm text-charcoal/60">No archived teams.</p>
            ) : (
              <ul className="divide-y divide-charcoal/10 rounded-2xl bg-white/70 ring-1 ring-charcoal/10">
                {archived.map((team) => (
                  <li key={team.id} className="px-4 py-3 text-sm">
                    <p className="break-words font-semibold text-charcoal">{team.name}</p>
                    {team.members.length > 0 ? (
                      <p className="break-words text-xs text-charcoal/60">
                        {team.members.map((m) => m.name).join(", ")}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            <Link href="/jobs/teams" className={backLinkClass}>
              Hide archived teams
            </Link>
          </>
        ) : (
          <Link href="/jobs/teams?archived=1" className={backLinkClass}>
            Show archived teams
          </Link>
        )}
      </section>
    </div>
  );
}
