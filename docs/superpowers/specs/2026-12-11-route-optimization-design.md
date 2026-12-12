# Module 7: route optimization

Status: Design approved by the owner in conversation (2026-12-11). Not built yet. Builds on Module 6 (teams, rounds, visits, the week board, field mode). Built in three stages (7a, 7b, 7c), each reviewed and merged on its own.

## Purpose

ACE runs one bakkie and one to three teams. Today a team's day is an ordered list with no idea where anything is. This module records where properties are, plans the day for the bakkie and every team so driving and waiting are as small as possible, guides each team on its phone from stop to stop, and suggests moving properties to another weekday or team so the work is shared fairly and the driving is shorter. A move is only ever a suggestion until the owner has talked to the client.

## Decisions (owner, 2026-12-11)

1. **Scope.** Suggest the order of stops, and suggest moving a property to another weekday or team.
2. **Map service: Google Maps** (map positions and drive times), called from the server only.
3. **One shared base.** One address (yard or office). Every team starts and ends the day there.
4. **Time on site is learned** from finished visits (arrival to completion), with a default for properties with too little history.
5. **Restrictions on a property:** allowed weekdays and an optional time window on the day (for example a school). Dates to avoid and "pinned to a team" are not included.
6. **One bakkie, all teams fit in it.** The bakkie drops a team, goes on to drop another, and fetches teams when their garden is done. A team whose next garden is within walking distance walks. Some gardens keep the bakkie on site. Some gardens are worked by all teams together.
7. **Walking is automatic by distance** (a limit the owner sets), with a per-pair override: "walkable" or "never walkable".
8. **Fair sharing** means both equal hours of real work and a similar number of gardens per team. Both are shown.
9. **A move needs a conversation first.** Suggested, then to discuss, then agreed (client said yes), then applied (the standing round and everything planned after it move). Declined moves are remembered and not suggested again. Nothing is ever sent to the client by the system.
10. **Teams' phones follow the plan.** After a job, the phone shows the next customer and how to get there. The order cannot be changed on the phone. A job opens only after the one before is completed or recorded as Not done.
11. Scale to design for: up to about 100 properties and 1 to 3 teams.

## Stages

| Stage           | Delivers                                                                                                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **7a Places**   | Map positions, drive and walk times, restrictions on properties, route settings, the owner's Routes pages for locations. Nothing changes in how days run.                     |
| **7b Day plan** | The "All teams" and "Bakkie stays" ticks on rounds, the day planner (order of stops plus the bakkie's tour), applying an order, and the next-stop guidance on the team phone. |
| **7c Moves**    | Suggested moves to another weekday or team, ranked, with the client-conversation steps.                                                                                       |

## 7a: Places

### Data (one migration, shown to the owner before it is applied)

- **Property** gains: `latitude` and `longitude` (decimal degrees, empty until found), `locationStatus` (`NONE`, `FOUND`, `NOT_FOUND`, `MANUAL`), `locatedAt`, `allowedWeekdays` (a list using the same weekday names as `preferredDay`; empty means any day), `windowStartMinute` and `windowEndMinute` (minutes after midnight, both or neither; start before end). The existing `preferredDay` stays and keeps its current use (suggesting a round's start date).
- **Route settings**, one singleton row: base address, base latitude and longitude, `dayStartMinute` (default 450, 07:30), `dayLengthMinutes` (default 480), `defaultOnSiteMinutes` (default 60), `walkLimitMeters` (default 1000), `maxMoveSuggestions` (default 10), and the monthly lookup caps (defaults 500 address lookups and 20,000 drive or walk time pairs; the owner aligns them with Google's current free allowance before go-live).
- **Travel times**: one row per ordered pair of places and mode (`DRIVE` or `WALK`): seconds, meters, `fetchedAt`. A place is a property id or the word `base`. A row is stale when either end's `locatedAt` is newer than `fetchedAt`, or the base position changed.
- **Walk overrides**: one row per unordered pair of properties, `walkable` true or false.
- **Lookup usage**: a count per month and kind (`GEOCODE`, `ROUTE_PAIRS`), read before every Google call.
- Staff only. No grant to the portal login, and the frozen portal rights test must still match exactly.

### Behaviour

- **Finding a position.** Saving a property whose address changed marks it `NONE`. An owner or manager presses **Find locations** on the Routes page (all properties still `NONE`), or **Find again** on one property. The server sends the address to Google's geocoding and stores the result as `FOUND`, or `NOT_FOUND`. For a property that can't be found, staff paste a Google map link or "latitude, longitude", which stores `MANUAL`. A result is never used by the planner until it is `FOUND` or `MANUAL`.
- **Drive and walk times.** Drive times come from Google's route matrix without live traffic (the cheapest kind). Only pairs that are missing or stale are requested, in batches. Walk times are requested only for pairs whose straight-line distance is under 1.5 times the walk limit. A pair is walkable when its walking distance is within the limit and the override does not say otherwise.
- **Time on site** (a pure function used by 7b and 7c): the median of the last five completed visits' (completion minus arrival) minutes for the property, kept between 10 and 480; with fewer than two such visits, `defaultOnSiteMinutes`.
- **Cost guard.** Each Google call first adds to the month's usage and is refused with a plain message at the cap. Lookups never run on page views; only on a button press or on saving an address, and the latter only marks the property for lookup.
- **Pages (owner and manager):** a Routes page with the "needs a location" list and the two buttons, the property form's new fields (allowed weekdays as ticks, time window, location status with the paste box), and a settings page for the route settings (owner only).
- **Privacy.** Addresses leave the system only in these lookups, from the server, using a key kept in the server's environment (never in the browser or in git). Positions are exported with the customer's data and cleared on anonymise, and the privacy coverage test is extended for them.

## 7b: Day plan

### Rounds

A round gains two ticks, both off by default: `allTeams` (every active team works it together) and `bakkieStays` (the bakkie stays on site for the whole visit).

- A joint round makes one visit under the round's own team (the lead). Other teams see it in their day as a joint stop, recorded by the lead team's phone, and it counts as completed for them when the lead completes it. On the week board it shows in every team's column.
- A joint round's team can't be changed by the planner (7c may change its weekday only).

### The planner

A pure function in core: given a date, the planned visits of that day by team and position, positions, travel times, time-on-site, windows, flags and settings, it returns the simulated day for a given order and a better order.

**Simulation rules** (the plan's tests pin these down exactly):

- All teams are at the base at the day start time, in the bakkie.
- A team's next stop is reached on foot when its pair with the current stop is walkable (it leaves when its job is finished); otherwise by the bakkie.
- When the bakkie is free it chooses the next action with the earliest arrival: drop an aboard team at its next stop (teams with the same next stop go together), or collect a finished team that is waiting. A team aboard is dropped before the bakkie picks up another team only if that drop arrives first.
- A stop that keeps the bakkie on site is chosen last among the drops of the teams aboard, and the bakkie cannot leave until that visit is finished.
- A joint stop starts when every team has arrived, takes the longest on-site time, and nothing else moves meanwhile.
- A team arriving before its stop's window start waits. A stop that would finish after its window end makes the plan **infeasible**, and it is reported with the stop named, never hidden.
- When everyone has finished, the bakkie collects the teams and returns to the base. The day's finish is that arrival.
- The result lists the legs and times (who is dropped or collected where, drive minutes, walking, waiting) and three totals: finish time, bakkie driving, team waiting.

**Search.** From the current order it tries moving a stop within a team's list and swapping stops, accepting changes that improve, in this order: earlier finish, then less driving, then less waiting. It is deterministic (no randomness), has an iteration cap, and keeps the current order unless the result is strictly better, so the suggestion is never worse than today's order. Limits: at most 6 teams and 20 stops per team and day; beyond that it says the day is too large to plan.

**What is planned.** Days from tomorrow, and today only while no visit of that day has started. Visits that are planned and not skipped, cancelled or missed. Properties without a position are left out and listed as "needs a location". Visits moved by hand keep their team and date; only the order is suggested.

### Pages (owner and manager)

On the Routes page, pick a day. It shows the current order and the suggested order side by side, each as a timeline with its totals, any infeasible or left-out warnings, and a link that opens the bakkie's tour in Google Maps (a plain address link, no extra lookup cost). **Apply order** renumbers the day's planned visits (the same locking as `reorderVisit`) and sets the rounds' standing positions to match, so later weeks follow; other days of the same team may need re-planning. **Discard** writes nothing. Applying is logged.

### Team phone (field mode)

- The day list shows the team's stops in order. A stop's job opens only when every earlier stop is completed or Not done; otherwise it shows "Finish the job before this one". The server checks it too, not just the screen.
- After a job is completed (or Not done), the phone shows the next stop: customer, address, a Map link, the time window if any, and how to get there: "Walk, about 8 minutes", or "The bakkie collects you from here, planned about 10:40". Times say "about". There is no live tracking.
- The next job is started with the same Arrived button as today. Photos, work list, notes and both sign-offs are unchanged.
- Without a saved plan or positions, the card shows only the next customer and the Map link.
- No new sign-in: teams use the existing hand-over. Crew cannot reorder anything.

## 7c: Moves

### Finding moves (owner and manager)

A **Find improvements** button scores every running round that is not already part of an open move. For each round it tries the other allowed weekdays and the other teams, and scores the affected days with the day planner. The score is the weekly driving minutes plus a balance penalty for the spread in each team's weekly work hours and weekly number of gardens (fortnightly rounds count half a week). A move is kept only when it improves the score by at least 10 minutes a week. Hard rules it must never break: the property's allowed weekdays and time window (a window that can't be met makes the move infeasible), the round's frequency and cycle, and the day length.

- **Cycles.** A weekly round may move to any weekday. A fortnightly round may move to another weekday in the same week of its cycle, never to the other week. Rounds repeating monthly or less often (3, 6 or 12 months) may change team but not weekday (their dates follow the calendar month); this is revisited later.
- **Joint rounds** may change weekday only.
- Results are the top `maxMoveSuggestions`, ranked by improvement, each scored against today's plan. After one is applied, the list is refreshed by running again.

### Each move

| Status        | Meaning                                                                                                                                                                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SUGGESTED`   | Found by the planner. Nothing has changed. Shows the property, from and to (weekday and team), weekly driving saved, and each team's hours and gardens before and after.                                                                             |
| `TO_DISCUSS`  | Staff pressed "I'll talk to the client". Shows the contact's name and phone (staff only) and takes a note.                                                                                                                                           |
| `AGREED`      | Staff recorded that the client agreed and chose the date the new day starts.                                                                                                                                                                         |
| `APPLIED`     | The round was changed through the existing round update (team, new weekday's start date within the same cycle, `dayPosition` from the day planner), its planned visits rebuilt and the visit refresh run, from the agreed date. Earlier visits stay. |
| `DECLINED`    | The client said no. The reason is kept and the planner never suggests that same move again. Staff may also add the client's limit to the property's allowed weekdays.                                                                                |
| `OUT_OF_DATE` | The round changed or ended after the suggestion. It cannot be applied; run Find improvements again.                                                                                                                                                  |

The system never emails or messages a client about a move. Moves can be taken back by editing the round as today.

### Data

One table `route_moves`: round, from team and weekday, to team and weekday, weekly minutes saved, the balance figures, status, note (staff typed, personal data), effective date, who and when for each step, created time. Notes are cleared on anonymise, and open moves of an anonymised customer's rounds become `OUT_OF_DATE`.

## Cross-cutting

- **Roles.** Owner and manager for every Routes page and action; the route settings page is owner only. Crew and handed-over phones reach only the day screens. Every core function checks the role first. All steps are written to the audit log (`route.located`, `route.plan_applied`, `route.move.*`).
- **Google client** sits behind an interface in core. Tests and development use a fake that makes positions and times from made-up coordinates. A real call needs the key and happens only in a checked, owner-approved manual run.
- **Concurrency.** Applying an order or a move takes the same property, team and visit locks as the existing board actions and re-reads the plan under the lock; a changed day is refused with "The day changed. Plan it again."
- **Failures.** A lookup that fails or hits the cap changes nothing and says why. A plan that can't be made says why. No page ever shows a raw error.
- **No new packages.** The Google calls use the platform's `fetch`.

## Testing

- **Unit:** time on site, walkable rule and overrides, the day simulation (drops, collections, walking, bakkie stays, joint stops, windows early and late, infeasible), the search never being worse than the current order, balance scoring, cycle rules, move filtering, the cap guard.
- **Database (made-up data only):** the new columns and tables, role checks, the portal login can read none of it, the applying of an order and of a move (locking and stale checks), the move status steps, anonymise and export coverage, and that joint visits appear for every team.
- **Real browser at phone size and desktop**, with made-up data and the fake map service: find locations, restrictions, plan a day and apply it, the team phone's fixed order and next-stop card, a move through every status.
- Typecheck, lint, unit tests and the build of both apps for every stage.

## Needs the owner's permission when the time comes

Each migration (shown first); creating the Google Cloud billing account and key (done by the owner, never handled by me) and the first real Google calls; adding the privacy notice wording about address lookups; pushing and each pull request.

## Go-live additions

A Google Maps Platform account with billing, a key restricted to the Geocoding and Routes services and a budget alert, set on the admin app only; confirm the current free allowance and set the monthly caps to match; update the privacy notice that addresses are sent to Google to find map positions; press Find locations on the live project; apply the three migrations.

## Not in this module

Live tracking of teams or the bakkie, traffic-aware times, more than one vehicle, a driver-only phone view, automatic messages to clients, moving a property without the conversation steps, planning beyond the 28-day visit horizon, a map inside the app (links only), changing a round's frequency, planning by unit inside a complex, dates to avoid, pinning a property to a team.
