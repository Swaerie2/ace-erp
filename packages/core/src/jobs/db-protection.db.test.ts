import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { dbTestsEnabled, withRollback } from "../testing/rollback";

// Database protections for Module 6. These need the 20261205120000_jobs migration applied.

/** New tables the portal role may read some columns of. */
const PORTAL_TABLES = [
  "property_units",
  "visits",
  "visit_items",
  "visit_photos",
  "visit_unit_notes",
  "visit_sign_offs",
  "visit_corrections",
  "report_links",
];

/** New tables the portal role has no access to at all. */
const STAFF_ONLY_TABLES = [
  "teams",
  "team_members",
  "rounds",
  "round_items",
  "visit_rounds",
  "field_sessions",
  "storage_deletions",
  "job_settings",
];

const TABLES = [...PORTAL_TABLES, ...STAFF_ONLY_TABLES];

type Tx = Prisma.TransactionClient;
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const text = (length: number) => "x".repeat(length);

/** A made-up property, team and member to hang rows on. */
async function site(tx: Tx) {
  const customer = await tx.customer.create({
    data: { type: "COMPANY", displayName: "ZZ E2E Job Protection" },
    select: { id: true },
  });
  const property = await tx.property.create({
    data: { customerId: customer.id, label: "ZZ E2E Complex", addressLine1: "1 Made Up Road" },
    select: { id: true },
  });
  const team = await tx.team.create({ data: { name: "ZZ E2E Team" }, select: { id: true } });
  const member = await tx.teamMember.create({
    data: { teamId: team.id, name: "ZZ E2E Member" },
    select: { id: true },
  });
  return { customerId: customer.id, propertyId: property.id, teamId: team.id, memberId: member.id };
}
type Site = Awaited<ReturnType<typeof site>>;

function visit(tx: Tx, s: Site, data: Partial<Prisma.VisitUncheckedCreateInput> = {}) {
  return tx.visit.create({
    data: {
      propertyId: s.propertyId,
      teamId: s.teamId,
      date: day("2099-01-05"),
      source: "EXTRA",
      ...data,
    },
  });
}

function round(tx: Tx, s: Site, data: Partial<Prisma.RoundUncheckedCreateInput> = {}) {
  return tx.round.create({
    data: {
      propertyId: s.propertyId,
      teamId: s.teamId,
      name: "ZZ E2E Round",
      frequency: "WEEKLY",
      startDate: day("2099-01-05"),
      createdById: "staff",
      ...data,
    },
  });
}

function unit(tx: Tx, s: Site, label = "12") {
  return tx.propertyUnit.create({ data: { propertyId: s.propertyId, label } });
}

function photo(tx: Tx, visitId: string, data: Partial<Prisma.VisitPhotoUncheckedCreateInput> = {}) {
  return tx.visitPhoto.create({
    data: {
      id: randomUUID(),
      visitId,
      phase: "BEFORE",
      byteSize: 1000,
      thumbSize: 100,
      width: 1600,
      height: 1200,
      ...data,
    },
  });
}

function item(tx: Tx, visitId: string, data: Partial<Prisma.VisitItemUncheckedCreateInput> = {}) {
  return tx.visitItem.create({
    data: { visitId, sortOrder: 1, description: "ZZ E2E work", ...data },
  });
}

function reportLink(
  tx: Tx,
  visitId: string,
  data: Partial<Prisma.ReportLinkUncheckedCreateInput> = {},
) {
  return tx.reportLink.create({
    data: { visitId, tokenHash: randomUUID(), expiresAt: day("2099-12-31"), ...data },
  });
}

function fieldSession(
  tx: Tx,
  s: Site,
  data: Partial<Prisma.FieldSessionUncheckedCreateInput> = {},
) {
  return tx.fieldSession.create({
    data: {
      tokenHash: randomUUID(),
      teamId: s.teamId,
      memberId: s.memberId,
      date: day("2099-01-05"),
      createdById: "staff",
      expiresAt: day("2099-01-06"),
      ...data,
    },
  });
}

async function columnPrivilege(tx: Tx, table: string, column: string, privilege: string) {
  const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
    select has_column_privilege('ace_portal', ${table}, ${column}, ${privilege}) as allowed`;
  return row?.allowed === true;
}

describe.skipIf(!dbTestsEnabled)("job database protections", () => {
  it("has row level security on for every job table", async () => {
    await withRollback(async (tx) => {
      const rls = await tx.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>`
        select relname, relrowsecurity from pg_class
        where relnamespace = 'public'::regnamespace and relname in (${Prisma.join(TABLES)})`;
      expect(rls.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
      for (const row of rls) expect(row.relrowsecurity, row.relname).toBe(true);
    });
  });

  it("gives the public roles nothing, and the portal role no table-wide access (its column grants are frozen in portal-role.db.test.ts)", async () => {
    await withRollback(async (tx) => {
      const roles = await tx.$queryRaw<{ rolname: string }[]>`
        select rolname from pg_roles where rolname in ('anon', 'authenticated', 'ace_portal')`;
      expect(roles.map((r) => r.rolname).sort()).toEqual(["ace_portal", "anon", "authenticated"]);
      for (const { rolname } of roles) {
        for (const table of TABLES) {
          for (const p of ["select", "insert", "update", "delete"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_table_privilege(${rolname}, ${table}, ${p}) as allowed`;
            expect(row?.allowed, `${rolname} ${p} on ${table}`).toBe(false);
          }
        }
      }
      // No column rights either: none for the public roles anywhere, none for the portal on the staff tables.
      const none = [
        ...["anon", "authenticated"].flatMap((role) => TABLES.map((table) => [role, table])),
        ...STAFF_ONLY_TABLES.map((table) => ["ace_portal", table]),
      ];
      for (const [role, table] of none) {
        for (const p of ["select", "insert", "update"]) {
          const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
            select has_any_column_privilege(${role}, ${table}, ${p}) as allowed`;
          expect(row?.allowed, `${role} ${p} on a column of ${table}`).toBe(false);
        }
      }
    });
  });

  it("gives the portal role exactly the job columns the report needs, and never the hidden ones", async () => {
    await withRollback(async (tx) => {
      for (const [table, column] of [
        ["report_links", "tokenHash"],
        ["visits", "status"],
        ["visits", "note"],
        ["visits", "siteNoSignReason"],
        ["visit_items", "undoneReason"],
        ["visit_photos", "thumbSize"],
        ["visit_sign_offs", "strokes"],
        ["visit_unit_notes", "reason"],
        ["visit_corrections", "text"],
        ["property_units", "label"],
        ["properties", "isComplex"],
      ] as const) {
        expect(await columnPrivilege(tx, table, column, "select"), `${table}.${column}`).toBe(true);
      }
      for (const [table, column] of [
        ["contacts", "receivesJobReports"],
        ["visits", "teamId"],
        ["visits", "notDoneReason"],
        ["visits", "notDoneNote"],
        ["visits", "reportStatus"],
        ["visits", "createdById"],
        ["visits", "reportSentAt"],
        ["visits", "position"],
        ["visits", "source"],
        ["visits", "adjusted"],
        ["visits", "sourceQuoteId"],
        ["visits", "rescheduledFromId"],
        ["visits", "createdAt"],
        ["visits", "updatedAt"],
        ["report_links", "createdById"],
        ["report_links", "createdAt"],
        ["visit_items", "roundId"],
        ["visit_photos", "byteSize"],
        ["visit_photos", "width"],
        ["visit_photos", "height"],
        ["visit_sign_offs", "createdAt"],
        ["visit_corrections", "createdById"],
        ["property_units", "archivedAt"],
        ["property_units", "createdAt"],
      ] as const) {
        expect(await columnPrivilege(tx, table, column, "select"), `${table}.${column}`).toBe(
          false,
        );
      }
      // The only writes: the two link view times.
      for (const column of ["firstViewedAt", "lastViewedAt"]) {
        expect(await columnPrivilege(tx, "report_links", column, "update"), column).toBe(true);
      }
      for (const [table, column] of [
        ["report_links", "tokenHash"],
        ["report_links", "expiresAt"],
        ["report_links", "revokedAt"],
        ["report_links", "visitId"],
        ["visits", "status"],
        ["visits", "note"],
        ["visit_items", "done"],
        ["visit_photos", "state"],
        ["visit_sign_offs", "name"],
        ["visit_corrections", "text"],
        ["property_units", "label"],
        ["properties", "isComplex"],
      ] as const) {
        expect(await columnPrivilege(tx, table, column, "update"), `${table}.${column}`).toBe(
          false,
        );
        expect(await columnPrivilege(tx, table, column, "insert"), `${table}.${column}`).toBe(
          false,
        );
      }
    });
  });

  it("has exactly the portal policies on the new tables", async () => {
    await withRollback(async (tx) => {
      const rows = await tx.$queryRaw<{ policy: string }[]>`
        select tablename::text || ':' || cmd || ':' || array_to_string(roles, ',') as policy
        from pg_policies
        where schemaname = 'public' and tablename in (${Prisma.join(TABLES)})`;
      expect(rows.map((r) => r.policy).sort()).toEqual(
        [
          ...PORTAL_TABLES.map((table) => `${table}:SELECT:ace_portal`),
          "report_links:UPDATE:ace_portal",
        ].sort(),
      );
    });
  });

  it("blocks the public API from reading jobs", async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    expect(url && key).toBeTruthy();
    for (const table of ["visits", "teams", "report_links", "field_sessions", "visit_sign_offs"]) {
      const res = await fetch(`${url}/rest/v1/${table}?select=*`, {
        headers: { apikey: key!, Authorization: `Bearer ${key}` },
      });
      expect([401, 403, 404], table).toContain(res.status);
    }
  });

  it("starts new rows with safe defaults", async () => {
    await withRollback(async (tx) => {
      const s = await site(tx);
      const contact = await tx.contact.create({
        data: { customerId: s.customerId, name: "ZZ E2E Contact" },
      });
      expect(contact.receivesJobReports).toBe(false);
      const property = await tx.property.findUniqueOrThrow({ where: { id: s.propertyId } });
      expect(property.isComplex).toBe(false);
      expect((await round(tx, s)).dayPosition).toBe(1);
      const v = await visit(tx, s);
      expect(v).toMatchObject({
        status: "PLANNED",
        position: 1,
        adjusted: false,
        reportStatus: "NOT_SENT",
      });
      expect((await photo(tx, v.id)).state).toBe("UPLOADING");
    });
  });

  it("accepts rows exactly at every limit", async () => {
    await withRollback(async (tx) => {
      const s = await site(tx);
      await tx.team.create({ data: { name: text(80) } });
      await tx.teamMember.create({ data: { teamId: s.teamId, name: text(80) } });
      const u = await unit(tx, s, text(20));
      const r = await round(tx, s, { name: text(80), dayPosition: 1 });
      await tx.roundItem.create({ data: { roundId: r.id, sortOrder: 1, description: text(200) } });
      const v = await visit(tx, s, { position: 1, note: text(1000), notDoneNote: text(1000) });
      await item(tx, v.id, { description: text(200), undoneReason: text(200) });
      await photo(tx, v.id, { byteSize: 1_048_576, thumbSize: 153_600 });
      await photo(tx, v.id, { byteSize: 1, thumbSize: 1 });
      await tx.visitUnitNote.create({ data: { visitId: v.id, unitId: u.id, reason: text(200) } });
      await tx.visitSignOff.create({ data: { visitId: v.id, kind: "TEAM", name: text(80) } });
      await tx.visitCorrection.create({
        data: { visitId: v.id, text: text(1000), createdById: "staff" },
      });
      for (const photoRetentionMonths of [6, 12]) {
        await tx.jobSettings.upsert({
          where: { id: "singleton" },
          create: { photoRetentionMonths },
          update: { photoRetentionMonths },
        });
      }
    });
  });

  const badRows: [string, string, (tx: Tx) => Promise<unknown>][] = [
    [
      "a second settings row",
      "job_settings_singleton",
      (tx) => tx.jobSettings.create({ data: { id: "other" } }),
    ],
    [
      "keeping photos for 9 months",
      "job_settings_retention_months",
      (tx) =>
        tx.jobSettings.upsert({
          where: { id: "singleton" },
          create: { photoRetentionMonths: 9 },
          update: { photoRetentionMonths: 9 },
        }),
    ],
    ["an empty team name", "teams_name_length", (tx) => tx.team.create({ data: { name: "" } })],
    [
      "a team name of 81 characters",
      "teams_name_length",
      (tx) => tx.team.create({ data: { name: text(81) } }),
    ],
    [
      "an empty member name",
      "team_members_name_length",
      async (tx) => tx.teamMember.create({ data: { teamId: (await site(tx)).teamId, name: "" } }),
    ],
    [
      "an empty unit label",
      "property_units_label_length",
      async (tx) => unit(tx, await site(tx), ""),
    ],
    [
      "a unit label of 21 characters",
      "property_units_label_length",
      async (tx) => unit(tx, await site(tx), text(21)),
    ],
    [
      "a round name of 81 characters",
      "rounds_name_length",
      async (tx) => round(tx, await site(tx), { name: text(81) }),
    ],
    [
      "a round at day position 0",
      "rounds_day_position_positive",
      async (tx) => round(tx, await site(tx), { dayPosition: 0 }),
    ],
    [
      "an empty round item",
      "round_items_description_length",
      async (tx) => {
        const r = await round(tx, await site(tx));
        return tx.roundItem.create({ data: { roundId: r.id, sortOrder: 1, description: "" } });
      },
    ],
    [
      "a visit at position 0",
      "visits_position_positive",
      async (tx) => visit(tx, await site(tx), { position: 0 }),
    ],
    [
      "a visit note of 1001 characters",
      "visits_note_length",
      async (tx) => visit(tx, await site(tx), { note: text(1001) }),
    ],
    [
      "a not-done note of 1001 characters",
      "visits_not_done_note_length",
      async (tx) => visit(tx, await site(tx), { notDoneNote: text(1001) }),
    ],
    [
      "a work item of 201 characters",
      "visit_items_description_length",
      async (tx) => item(tx, (await visit(tx, await site(tx))).id, { description: text(201) }),
    ],
    [
      "an undone reason of 201 characters",
      "visit_items_undone_reason_length",
      async (tx) => item(tx, (await visit(tx, await site(tx))).id, { undoneReason: text(201) }),
    ],
    [
      "an empty photo",
      "visit_photos_byte_size_range",
      async (tx) => photo(tx, (await visit(tx, await site(tx))).id, { byteSize: 0 }),
    ],
    [
      "a photo over 1 MB",
      "visit_photos_byte_size_range",
      async (tx) => photo(tx, (await visit(tx, await site(tx))).id, { byteSize: 1_048_577 }),
    ],
    [
      "an empty small photo",
      "visit_photos_thumb_size_range",
      async (tx) => photo(tx, (await visit(tx, await site(tx))).id, { thumbSize: 0 }),
    ],
    [
      "a small photo over 150 KB",
      "visit_photos_thumb_size_range",
      async (tx) => photo(tx, (await visit(tx, await site(tx))).id, { thumbSize: 153_601 }),
    ],
    [
      "a unit reason of 201 characters",
      "visit_unit_notes_reason_length",
      async (tx) => {
        const s = await site(tx);
        const v = await visit(tx, s);
        const u = await unit(tx, s);
        return tx.visitUnitNote.create({
          data: { visitId: v.id, unitId: u.id, reason: text(201) },
        });
      },
    ],
    [
      "an empty signer name",
      "visit_sign_offs_name_length",
      async (tx) => {
        const v = await visit(tx, await site(tx));
        return tx.visitSignOff.create({ data: { visitId: v.id, kind: "SITE", name: "" } });
      },
    ],
    [
      "a correction of 1001 characters",
      "visit_corrections_text_length",
      async (tx) => {
        const v = await visit(tx, await site(tx));
        return tx.visitCorrection.create({
          data: { visitId: v.id, text: text(1001), createdById: "staff" },
        });
      },
    ],
    [
      "a report link that expires when it is made",
      "report_links_expires_after_created",
      async (tx) => {
        const v = await visit(tx, await site(tx));
        return reportLink(tx, v.id, { createdAt: day("2099-01-05"), expiresAt: day("2099-01-05") });
      },
    ],
    [
      "a hand-over that expires before it is made",
      "field_sessions_expires_after_created",
      async (tx) =>
        fieldSession(tx, await site(tx), {
          createdAt: day("2099-01-05"),
          expiresAt: day("2099-01-04"),
        }),
    ],
  ];
  for (const [label, constraint, write] of badRows) {
    it(`rejects ${label}`, async () => {
      await expect(withRollback(write)).rejects.toThrow(new RegExp(constraint));
    });
  }

  const duplicates: [string, (tx: Tx, s: Site) => Promise<unknown>][] = [
    [
      "the same unit label twice on a property",
      async (tx, s) => {
        await unit(tx, s);
        await unit(tx, s);
      },
    ],
    [
      "the same round on the same date twice",
      async (tx, s) => {
        const r = await round(tx, s);
        for (let i = 0; i < 2; i++) {
          const v = await visit(tx, s, { source: "ROUND" });
          await tx.visitRound.create({
            data: { visitId: v.id, roundId: r.id, roundDate: day("2099-01-05") },
          });
        }
      },
    ],
    [
      "rescheduling a visit twice",
      async (tx, s) => {
        const missed = await visit(tx, s, { status: "MISSED" });
        await visit(tx, s, { source: "RESCHEDULE", rescheduledFromId: missed.id });
        await visit(tx, s, { source: "RESCHEDULE", rescheduledFromId: missed.id });
      },
    ],
    [
      "a second team signature on a visit",
      async (tx, s) => {
        const v = await visit(tx, s);
        for (let i = 0; i < 2; i++) {
          await tx.visitSignOff.create({
            data: { visitId: v.id, kind: "TEAM", name: "ZZ E2E Member" },
          });
        }
      },
    ],
    [
      "a second reason for a unit on a visit",
      async (tx, s) => {
        const v = await visit(tx, s);
        const u = await unit(tx, s);
        for (let i = 0; i < 2; i++) {
          await tx.visitUnitNote.create({
            data: { visitId: v.id, unitId: u.id, reason: "ZZ E2E reason" },
          });
        }
      },
    ],
  ];
  for (const [label, write] of duplicates) {
    it(`rejects ${label}`, async () => {
      await expect(withRollback(async (tx) => write(tx, await site(tx)))).rejects.toThrow(
        /Unique constraint|duplicate key/,
      );
    });
  }
});

// The portal's own database login (the ace_portal role): it sees completed visits only, and only photos that
// arrived in storage.
describe.skipIf(!dbTestsEnabled)("ace_portal row rules for jobs", () => {
  const AS_PORTAL = `SET LOCAL ROLE "ace_portal"`;
  const CHILDREN = [
    "visit_items",
    "visit_photos",
    "visit_sign_offs",
    "visit_unit_notes",
    "visit_corrections",
  ];

  async function visitWithEverything(tx: Tx, s: Site, unitId: string, status: Status) {
    const v = await visit(tx, s, { status });
    await item(tx, v.id);
    await photo(tx, v.id, { state: "STORED", unitId });
    await tx.visitSignOff.create({ data: { visitId: v.id, kind: "TEAM", name: "ZZ E2E Member" } });
    await tx.visitUnitNote.create({ data: { visitId: v.id, unitId, reason: "ZZ E2E reason" } });
    await tx.visitCorrection.create({
      data: { visitId: v.id, text: "ZZ E2E correction", createdById: "staff" },
    });
    return v.id;
  }
  type Status = NonNullable<Prisma.VisitUncheckedCreateInput["status"]>;

  async function count(tx: Tx, table: string, column: string, id: string) {
    const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
      `select "id" from ${table} where "${column}" = '${id}'::uuid`,
    );
    return rows.length;
  }

  it("reads a completed visit and what belongs to it, and nothing of any other visit", async () => {
    await withRollback(async (tx) => {
      const s = await site(tx);
      const u = await unit(tx, s);
      const done = await visitWithEverything(tx, s, u.id, "COMPLETED");
      const others: string[] = [];
      for (const status of ["PLANNED", "IN_PROGRESS", "MISSED", "SKIPPED", "CANCELLED"] as const) {
        others.push(await visitWithEverything(tx, s, u.id, status));
      }
      await tx.$executeRawUnsafe(AS_PORTAL);
      expect(await count(tx, "visits", "id", done)).toBe(1);
      for (const table of CHILDREN) {
        expect(await count(tx, table, "visitId", done), table).toBe(1);
      }
      for (const id of others) {
        expect(await count(tx, "visits", "id", id)).toBe(0);
        for (const table of CHILDREN) {
          expect(await count(tx, table, "visitId", id), table).toBe(0);
        }
      }
      expect(await count(tx, "property_units", "id", u.id)).toBe(1);
      await tx.$executeRawUnsafe(`RESET ROLE`);
    });
  });

  it("never reads a photo that is still uploading", async () => {
    await withRollback(async (tx) => {
      const v = await visit(tx, await site(tx), { status: "COMPLETED" });
      const stored = await photo(tx, v.id, { state: "STORED" });
      const uploading = await photo(tx, v.id);
      await tx.$executeRawUnsafe(AS_PORTAL);
      expect(await count(tx, "visit_photos", "id", stored.id)).toBe(1);
      expect(await count(tx, "visit_photos", "id", uploading.id)).toBe(0);
      await tx.$executeRawUnsafe(`RESET ROLE`);
    });
  });

  it("can note when a report link was first and last opened", async () => {
    await withRollback(async (tx) => {
      const v = await visit(tx, await site(tx), { status: "COMPLETED" });
      const link = await reportLink(tx, v.id);
      await tx.$executeRawUnsafe(AS_PORTAL);
      const changed = await tx.$executeRawUnsafe(
        `update report_links set "firstViewedAt" = now(), "lastViewedAt" = now()
         where "id" = '${link.id}'::uuid`,
      );
      expect(changed).toBe(1);
      await tx.$executeRawUnsafe(`RESET ROLE`);
      const after = await tx.reportLink.findUniqueOrThrow({ where: { id: link.id } });
      expect(after.firstViewedAt).toBeInstanceOf(Date);
      expect(after.lastViewedAt).toBeInstanceOf(Date);
    });
  });

  const refused: [string, string][] = [
    ["reading every visit column", `select * from visits limit 1`],
    ["reading a visit's team", `select "teamId" from visits limit 1`],
    ["reading why a visit was not done", `select "notDoneNote" from visits limit 1`],
    ["reading the report send state", `select "reportStatus" from visits limit 1`],
    ["reading who made a report link", `select "createdById" from report_links limit 1`],
    ["reading who gets job reports", `select "receivesJobReports" from contacts limit 1`],
    ["reading teams", `select "id" from teams limit 1`],
    ["reading team members", `select "id" from team_members limit 1`],
    ["reading rounds", `select "id" from rounds limit 1`],
    ["reading round items", `select "id" from round_items limit 1`],
    ["reading visit rounds", `select "id" from visit_rounds limit 1`],
    ["reading hand-overs", `select "id" from field_sessions limit 1`],
    ["reading the files waiting to be deleted", `select "id" from storage_deletions limit 1`],
    ["reading the job settings", `select "id" from job_settings limit 1`],
    ["changing a visit", `update visits set "note" = 'x'`],
    ["changing a work item", `update visit_items set "done" = true`],
    ["deleting photos", `delete from visit_photos`],
    ["adding a report link", `insert into report_links ("id") values (gen_random_uuid())`],
    ["changing a link's expiry", `update report_links set "expiresAt" = now()`],
    ["deleting report links", `delete from report_links`],
    ["changing the complex switch", `update properties set "isComplex" = true`],
  ];
  for (const [label, sql] of refused) {
    it(`refuses ${label}`, async () => {
      await expect(
        withRollback(async (tx) => {
          await tx.$executeRawUnsafe(AS_PORTAL);
          await tx.$queryRawUnsafe(sql);
        }),
      ).rejects.toThrow(
        /permission denied for (table|column|relation)|violates row-level security/i,
      );
    });
  }
});
