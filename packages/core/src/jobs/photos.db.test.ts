import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, type Actor } from "../customers/access";
import { getDb } from "../db";
import type { Prisma } from "../generated/prisma/client";
import type { TxRunner } from "../portal/access";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import type { JobActor } from "./access";
import { runCleanupNow } from "./cleanup";
import { endFieldSession, resolveFieldSession, startFieldSession } from "./field-sessions";
import type { PhotoPhaseValue, VisitStatusValue } from "./labels";
import { PHOTO_MAX_BYTES, THUMB_MAX_BYTES } from "./photo-rules";
import {
  PHOTO_MESSAGES,
  readPhoto,
  readPhotoForReport,
  removePhoto,
  uploadVisitPhoto,
  type PhotoUpload,
} from "./photos";
import { memoryPhotoStorage, photoKeys, type MemoryPhotoStorage } from "./storage";
import { JOB_MESSAGES } from "./store";
import {
  changedWhileLocking,
  makeJobProperty,
  makeMember,
  makeTeam,
  makeVisit,
  manager,
  owner,
  UNTOUCHED,
} from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** 10:00 on Monday 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
const TODAY = "2099-06-15";
const MEMBER_NAME = "ZZ E2E Thandi Photos";
const MANAGER_NAME = "ZZ E2E Manager Photos";
const SECRET = "zz-e2e-made-up-report-media-secret-0123456789";
const REPORT_ENV: NodeJS.ProcessEnv = { NODE_ENV: "production", REPORT_MEDIA_SECRET: SECRET };

// --- made-up JPEG files: real markers and lengths, made-up picture data ---------------------------

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const word = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff];
const segment = (marker: number, payload: number[]): number[] => [
  0xff,
  marker,
  ...word(payload.length + 2),
  ...payload,
];
const frame = (width: number, height: number) =>
  segment(0xc0, [8, ...word(height), ...word(width), 1, 1, 0x11, 0]);
/** A JFIF header with its thumbnail size: kept exactly as it is. */
const JFIF = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
/** A JFIF header without the thumbnail size: cleaning writes it back 2 bytes longer. */
const SHORT_JFIF = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1]);
const EXIF = segment(0xe1, [...ascii("Exif"), 0, 0, ...ascii("ZZ E2E gps -33.92 18.42")]);
const DQT = segment(0xdb, [0, ...new Array<number>(64).fill(1)]);
const DHT = segment(0xc4, [0, 1, ...new Array<number>(15).fill(0), 0]);
const SOS = segment(0xda, [1, 1, 0, 0, 63, 0]);

/** A made-up JPEG of exactly `size` bytes (or a small one). */
function jpeg(
  opts: { size?: number; width?: number; height?: number; exif?: boolean; short?: boolean } = {},
): Uint8Array {
  const head = [
    0xff,
    0xd8,
    ...(opts.short ? SHORT_JFIF : JFIF),
    ...(opts.exif ? EXIF : []),
    ...DQT,
    ...frame(opts.width ?? 1600, opts.height ?? 1200),
    ...DHT,
    ...SOS,
  ];
  const dataLength = opts.size === undefined ? 40 : opts.size - head.length - 2;
  const out = new Uint8Array(head.length + dataLength + 2);
  out.set(head, 0);
  out.fill(0x5a, head.length, head.length + dataLength);
  out.set([0xff, 0xd9], head.length + dataLength);
  return out;
}

const has = (haystack: Uint8Array, needle: string): boolean =>
  Buffer.from(haystack).includes(Buffer.from(needle, "latin1"));

/**
 * Asks for a storage key's lock on a second connection, in a statement of its own, so a lock it gets is
 * dropped again at once.
 */
async function keyFreeElsewhere(key: string) {
  const rows = await getDb().$queryRaw<{ free: boolean }[]>`
    select pg_try_advisory_xact_lock(hashtextextended(${key}, 7)) as free`;
  return rows[0]?.free;
}

// --- set-up -------------------------------------------------------------------------------------

const managerJob: JobActor = { kind: "staff", actor: manager, name: MANAGER_NAME };
const staffJob = (actor: Actor): JobActor => ({ kind: "staff", actor, name: MANAGER_NAME });

/** Runs every "transaction" of the function inside the test's own rolled-back one. */
const runIn =
  (tx: Tx): TxRunner =>
  (fn) =>
    fn(tx);

async function setUp(tx: Tx, opts: { isComplex?: boolean; status?: VisitStatusValue } = {}) {
  const teamA = await makeTeam(tx);
  const teamB = await makeTeam(tx);
  const member = await makeMember(tx, teamA, { name: MEMBER_NAME });
  const property = await makeJobProperty(tx, opts.isComplex ? { isComplex: true } : {});
  const visit = await makeVisit(tx, {
    propertyId: property.propertyId,
    teamId: teamA,
    date: TODAY,
    status: opts.status ?? "IN_PROGRESS",
  });
  const otherTeamVisit = await makeVisit(tx, {
    propertyId: property.propertyId,
    teamId: teamB,
    date: TODAY,
    status: "IN_PROGRESS",
  });
  await tx.visit.updateMany({
    where: { id: { in: [visit, otherTeamVisit] } },
    data: { updatedAt: UNTOUCHED },
  });
  const storage = memoryPhotoStorage();
  return {
    ...property,
    teamA,
    teamB,
    member,
    visit,
    otherTeamVisit,
    storage,
    deps: { runTx: runIn(tx), storage },
  };
}
type SetUp = Awaited<ReturnType<typeof setUp>>;

async function handOver(tx: Tx, s: SetUp): Promise<JobActor> {
  const { token } = await startFieldSession(
    tx,
    manager,
    { teamId: s.teamA, memberId: s.member },
    NOW,
  );
  const field = await resolveFieldSession(tx, token, NOW);
  if (!field) throw new Error("the hand-over did not resolve");
  return field;
}

const upload = (overrides: Partial<PhotoUpload> = {}): PhotoUpload => ({
  photoId: randomUUID(),
  phase: "BEFORE",
  unitId: null,
  full: jpeg({ exif: true }),
  thumb: jpeg({ width: 480, height: 360 }),
  ...overrides,
});

async function refusal(attempt: Promise<unknown>): Promise<Error> {
  const error = await attempt.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(Error);
  return error as Error;
}

async function expectMessage(attempt: Promise<unknown>, message: string) {
  const error = await refusal(attempt);
  expect(error).toBeInstanceOf(DomainError);
  expect(error.message).toBe(message);
}

const photoRow = (tx: Tx, id: string) =>
  tx.visitPhoto.findUnique({
    where: { id },
    select: {
      visitId: true,
      unitId: true,
      phase: true,
      state: true,
      byteSize: true,
      thumbSize: true,
      width: true,
      height: true,
    },
  });

const queuedKeys = async (tx: Tx, keys: readonly string[]) =>
  (
    await tx.storageDeletion.findMany({
      where: { objectKey: { in: [...keys] } },
      select: { objectKey: true },
    })
  )
    .map((row) => row.objectKey)
    .sort();

/** A photo row written straight to the database, with its files in the storage. */
async function storedPhoto(
  tx: Tx,
  storage: MemoryPhotoStorage,
  visitId: string,
  opts: { phase?: PhotoPhaseValue; uploading?: boolean } = {},
): Promise<string> {
  const id = randomUUID();
  await tx.visitPhoto.create({
    data: {
      id,
      visitId,
      phase: opts.phase ?? "BEFORE",
      state: opts.uploading ? "UPLOADING" : "STORED",
      byteSize: 200_000,
      thumbSize: 20_000,
      width: 1600,
      height: 1200,
    },
  });
  const keys = photoKeys(visitId, id);
  await storage.put(keys.full, new Uint8Array([1, 1, 1]), "image/jpeg");
  await storage.put(keys.small, new Uint8Array([2, 2]), "image/jpeg");
  return id;
}

async function auditText(tx: Tx, since: Date): Promise<string> {
  const rows = await tx.auditLog.findMany({
    where: { at: { gte: since } },
    select: { action: true, after: true, before: true, entityType: true, entityId: true },
  });
  return JSON.stringify(rows);
}

// --- uploading ----------------------------------------------------------------------------------

describe.skipIf(!dbTestsEnabled)("uploading a photo", () => {
  it("stores the cleaned files, with their real sizes, and marks the photo stored", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      const input = upload();
      const since = new Date();
      expect(await uploadVisitPhoto(s.deps, field, s.visit, input, NOW)).toBe("stored");

      const keys = photoKeys(s.visit, input.photoId);
      const full = s.storage.files.get(keys.full)!;
      const small = s.storage.files.get(keys.small)!;
      expect(has(input.full, "ZZ E2E gps")).toBe(true);
      expect(has(full, "ZZ E2E gps")).toBe(false);
      expect(has(full, "Exif")).toBe(false);
      expect(full.length).toBeLessThan(input.full.length);
      expect(s.storage.contentTypes.get(keys.full)).toBe("image/jpeg");
      expect(s.storage.contentTypes.get(keys.small)).toBe("image/jpeg");
      expect(await photoRow(tx, input.photoId)).toEqual({
        visitId: s.visit,
        unitId: null,
        phase: "BEFORE",
        state: "STORED",
        byteSize: full.length,
        thumbSize: small.length,
        width: 1600,
        height: 1200,
      });

      const text = await auditText(tx, since);
      expect(text).toContain("visit.photo_added");
      expect(text).toContain(input.photoId);
      expect(text).not.toContain(MEMBER_NAME);
      expect(text).not.toContain("visits/");
    });
  });

  it("locks the visit before the photo row is written, so completion cannot miss it", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const seen: Date[] = [];
      s.storage.hooks.put = async () => {
        const visit = await tx.visit.findUniqueOrThrow({
          where: { id: s.visit },
          select: { updatedAt: true },
        });
        seen.push(visit.updatedAt);
      };
      await uploadVisitPhoto(s.deps, managerJob, s.visit, upload(), NOW);
      expect(seen).toHaveLength(2);
      expect(seen.every((at) => at.getTime() !== UNTOUCHED.getTime())).toBe(true);
    });
  });

  it("allows a not-done photo before arriving, but a before or after photo only once arrived", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx, { status: "PLANNED" });
      await expectMessage(
        uploadVisitPhoto(s.deps, managerJob, s.visit, upload({ phase: "AFTER" }), NOW),
        JOB_MESSAGES.jobNotArrived,
      );
      expect(
        await uploadVisitPhoto(s.deps, managerJob, s.visit, upload({ phase: "NOT_DONE" }), NOW),
      ).toBe("stored");
    });
  });

  it("refuses a completed, missed or skipped job", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const cases: [VisitStatusValue, string][] = [
        ["COMPLETED", JOB_MESSAGES.jobCompleted],
        ["MISSED", JOB_MESSAGES.jobClosed],
        ["SKIPPED", JOB_MESSAGES.jobClosed],
      ];
      for (const [status, message] of cases) {
        await tx.visit.update({ where: { id: s.visit }, data: { status } });
        for (const phase of ["BEFORE", "NOT_DONE"] as const) {
          const input = upload({ phase });
          await expectMessage(uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW), message);
          expect(await photoRow(tx, input.photoId)).toBeNull();
        }
      }
      expect(s.storage.files.size).toBe(0);
    });
  });

  it("refuses another team's job on a handed-over phone, with the one answer", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      const input = upload();
      await expectMessage(
        uploadVisitPhoto(s.deps, field, s.otherTeamVisit, input, NOW),
        JOB_MESSAGES.jobNotFound,
      );
      expect(await photoRow(tx, input.photoId)).toBeNull();
      expect(s.storage.files.size).toBe(0);
    });
  });

  it("refuses a phone whose planned job was moved to another team or day while it waited for the lock", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx, { status: "PLANNED" });
      const field = await handOver(tx, s);
      const moves = [
        () => tx.visit.update({ where: { id: s.visit }, data: { teamId: s.teamB } }),
        () =>
          tx.visit.update({
            where: { id: s.visit },
            data: { date: new Date("2099-06-16T00:00:00.000Z") },
          }),
      ];
      for (const move of moves) {
        const input = upload({ phase: "NOT_DONE" });
        const runTx: TxRunner = (fn) => fn(changedWhileLocking(tx, s.visit, move));
        await expectMessage(
          uploadVisitPhoto({ runTx, storage: s.storage }, field, s.visit, input, NOW),
          JOB_MESSAGES.jobNotFound,
        );
        expect(await photoRow(tx, input.photoId)).toBeNull();
        expect(s.storage.files.size).toBe(0);
        await tx.visit.update({
          where: { id: s.visit },
          data: { teamId: s.teamA, date: new Date(`${TODAY}T00:00:00.000Z`) },
        });
      }
    });
  });

  it("refuses removing a photo once the hand-over was ended while the phone waited for the lock", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      if (field.kind !== "field") throw new Error("expected a field actor");
      const id = await storedPhoto(tx, s.storage, s.visit);
      const end = () => endFieldSession(tx, manager, field.sessionId, NOW);
      await expectMessage(
        removePhoto(changedWhileLocking(tx, s.visit, end), field, s.visit, id, NOW),
        JOB_MESSAGES.jobNotFound,
      );
      expect(await photoRow(tx, id)).not.toBeNull();
    });
  });

  it("refuses a file that is not a photo, or too large once cleaned", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const refused: [Partial<PhotoUpload>, string][] = [
        [{ full: new Uint8Array([1, 2, 3]) }, "That is not a photo we can use."],
        [{ thumb: new Uint8Array([0xff, 0xd8]) }, "That is not a photo we can use."],
        [{ full: jpeg({ size: PHOTO_MAX_BYTES + 1 }) }, "That photo is too large."],
        // Exactly at the limit as sent, but 2 bytes over once the short header is written back.
        [{ full: jpeg({ size: PHOTO_MAX_BYTES, short: true }) }, "That photo is too large."],
        [{ thumb: jpeg({ size: THUMB_MAX_BYTES + 1 }) }, "That photo is too large."],
        [{ thumb: jpeg({ size: THUMB_MAX_BYTES, short: true }) }, "That photo is too large."],
      ];
      for (const [overrides, message] of refused) {
        const input = upload(overrides);
        await expectMessage(uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW), message);
        expect(await photoRow(tx, input.photoId)).toBeNull();
      }
      expect(s.storage.files.size).toBe(0);

      const atLimit = upload({
        full: jpeg({ size: PHOTO_MAX_BYTES }),
        thumb: jpeg({ size: THUMB_MAX_BYTES, width: 480, height: 360 }),
      });
      expect(await uploadVisitPhoto(s.deps, managerJob, s.visit, atLimit, NOW)).toBe("stored");
      const row = await photoRow(tx, atLimit.photoId);
      expect(row?.byteSize).toBe(PHOTO_MAX_BYTES);
      expect(row?.thumbSize).toBe(THUMB_MAX_BYTES);
    });
  });

  it("keeps to the photo limits and the property's units", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const unit = await tx.propertyUnit.create({
        data: { propertyId: s.propertyId, label: "ZZ1" },
        select: { id: true },
      });
      await expectMessage(
        uploadVisitPhoto(s.deps, managerJob, s.visit, upload({ unitId: unit.id }), NOW),
        "This property has no units, so a photo cannot have a unit number.",
      );
      for (let i = 0; i < 12; i += 1) await storedPhoto(tx, s.storage, s.visit);
      const input = upload({ phase: "AFTER" });
      await expectMessage(
        uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW),
        "A job can have at most 12 photos.",
      );
      expect(await photoRow(tx, input.photoId)).toBeNull();
    });
  });

  it("on a complex, takes only an unarchived unit of this property", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx, { isComplex: true });
      const other = await makeJobProperty(tx, { isComplex: true });
      const [mine, archived, foreign] = await Promise.all([
        tx.propertyUnit.create({ data: { propertyId: s.propertyId, label: "ZZ1" } }),
        tx.propertyUnit.create({
          data: { propertyId: s.propertyId, label: "ZZ2", archivedAt: new Date() },
        }),
        tx.propertyUnit.create({ data: { propertyId: other.propertyId, label: "ZZ3" } }),
      ]);
      for (const unitId of [archived.id, foreign.id, randomUUID(), "not-a-uuid"]) {
        await expectMessage(
          uploadVisitPhoto(s.deps, managerJob, s.visit, upload({ unitId }), NOW),
          JOB_MESSAGES.unitNotFound,
        );
      }
      const input = upload({ unitId: mine.id });
      expect(await uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW)).toBe("stored");
      expect((await photoRow(tx, input.photoId))?.unitId).toBe(mine.id);
    });
  });

  it("refuses a photo id that is not a uuid, or a phase it does not know", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      await expectMessage(
        uploadVisitPhoto(s.deps, managerJob, s.visit, upload({ photoId: "../../x" }), NOW),
        PHOTO_MESSAGES.retake,
      );
      await expectMessage(
        uploadVisitPhoto(
          s.deps,
          managerJob,
          s.visit,
          upload({ phase: "DURING" as PhotoPhaseValue }),
          NOW,
        ),
        PHOTO_MESSAGES.choosePhase,
      );
      expect(s.storage.files.size).toBe(0);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("an upload tried again", () => {
  it("counts a resumed upload as new, so the clean-up of stale uploads leaves it alone", async () => {
    await withRollback(async (tx) => {
      await tx.jobSettings.deleteMany({});
      const s = await setUp(tx);
      const id = await storedPhoto(tx, s.storage, s.visit, { uploading: true });
      await tx.visitPhoto.update({
        where: { id },
        data: { createdAt: new Date(NOW.getTime() - 3 * 86_400_000) },
      });
      s.storage.files.clear();
      let cleaned = false;
      s.storage.hooks.put = async () => {
        if (cleaned) return;
        cleaned = true;
        // The office's clean-up runs between the two transactions of the upload.
        await runCleanupNow({ runTx: runIn(tx), storage: memoryPhotoStorage() }, owner, NOW);
      };
      expect(
        await uploadVisitPhoto(s.deps, managerJob, s.visit, upload({ photoId: id }), NOW),
      ).toBe("stored");
      const row = await tx.visitPhoto.findUniqueOrThrow({ where: { id } });
      expect(row.state).toBe("STORED");
      expect(row.createdAt).toEqual(NOW);
    });
  });

  it("a failed try leaves the row alone once a later try has taken it over", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const input = upload();
      const later = new Date(NOW.getTime() + 5000);
      s.storage.hooks.put = async () => {
        // Another try of the same photo resumes the row (a later stamp), then this try's storing fails.
        await tx.visitPhoto.update({ where: { id: input.photoId }, data: { createdAt: later } });
        throw new Error("ZZ E2E made-up storage failure");
      };
      await expectMessage(
        uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW),
        PHOTO_MESSAGES.notSaved,
      );
      const row = await tx.visitPhoto.findUnique({ where: { id: input.photoId } });
      expect(row?.state).toBe("UPLOADING");
      expect(row?.createdAt).toEqual(later);
      expect(await queuedKeys(tx, Object.values(photoKeys(s.visit, input.photoId)))).toEqual([]);
    });
  });

  it("finishes a photo that was left uploading, in the same row", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const id = await storedPhoto(tx, s.storage, s.visit, { uploading: true });
      s.storage.files.clear();
      const input = upload({ photoId: id });
      expect(await uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW)).toBe("stored");
      const row = await photoRow(tx, id);
      expect(row?.state).toBe("STORED");
      expect(row?.byteSize).toBe(s.storage.files.get(photoKeys(s.visit, id).full)!.length);
      expect(await tx.visitPhoto.count({ where: { visitId: s.visit } })).toBe(1);
    });
  });

  it("says a stored photo is already stored, and changes nothing", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const input = upload();
      await uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW);
      const puts = s.storage.putCount;
      // Even once the job is completed, a late retry is answered calmly.
      await tx.visit.update({
        where: { id: s.visit },
        data: { status: "COMPLETED", updatedAt: UNTOUCHED },
      });
      expect(await uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW)).toBe(
        "already stored",
      );
      expect(s.storage.putCount).toBe(puts);
      const visit = await tx.visit.findUniqueOrThrow({ where: { id: s.visit } });
      expect(visit.updatedAt).toEqual(UNTOUCHED);
    });
  });

  it("matches an id sent in capitals to its row, and keys the files in lowercase", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const photoId = randomUUID();
      const input = upload({ photoId: photoId.toUpperCase() });
      expect(await uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW)).toBe("stored");
      expect(s.storage.files.has(photoKeys(s.visit, photoId).full)).toBe(true);
      expect([...s.storage.files.keys()].every((key) => key === key.toLowerCase())).toBe(true);
      expect(await uploadVisitPhoto(s.deps, managerJob, s.visit, upload({ photoId }), NOW)).toBe(
        "already stored",
      );
    });
  });

  it("refuses the same id on another job, or with another phase or unit", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const elsewhere = await makeVisit(tx, {
        propertyId: s.propertyId,
        teamId: s.teamA,
        date: TODAY,
        status: "IN_PROGRESS",
      });
      const taken = await storedPhoto(tx, s.storage, elsewhere);
      await expectMessage(
        uploadVisitPhoto(s.deps, managerJob, s.visit, upload({ photoId: taken }), NOW),
        PHOTO_MESSAGES.retake,
      );
      const waiting = await storedPhoto(tx, s.storage, s.visit, { uploading: true });
      await expectMessage(
        uploadVisitPhoto(
          s.deps,
          managerJob,
          s.visit,
          upload({ photoId: waiting, phase: "AFTER" }),
          NOW,
        ),
        PHOTO_MESSAGES.retake,
      );
      expect((await photoRow(tx, taken))?.visitId).toBe(elsewhere);
      expect((await photoRow(tx, waiting))?.state).toBe("UPLOADING");
    });
  });
});

describe.skipIf(!dbTestsEnabled)("an upload the storage could not take", () => {
  it("leaves no row, queues both files for deletion and asks to try again", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const input = upload();
      s.storage.failing.put = true;
      await expectMessage(
        uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW),
        "The photo could not be saved. Try again.",
      );
      expect(await photoRow(tx, input.photoId)).toBeNull();
      const keys = photoKeys(s.visit, input.photoId);
      expect(await queuedKeys(tx, [keys.full, keys.small])).toEqual([keys.full, keys.small].sort());

      // Tried again once the storage answers: the files are no longer waiting to be deleted.
      s.storage.failing.put = false;
      expect(await uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW)).toBe("stored");
      expect(await queuedKeys(tx, [keys.full, keys.small])).toEqual([]);
      expect((await photoRow(tx, input.photoId))?.state).toBe("STORED");
    });
  });

  it("only fails after the first file was stored: the same clean-up applies", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const input = upload();
      s.storage.hooks.put = (key) => {
        if (key.endsWith(".s.jpg")) throw new Error("ZZ E2E storage said: secret bucket detail");
      };
      const error = await refusal(uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW));
      expect(error.message).toBe("The photo could not be saved. Try again.");
      expect(await photoRow(tx, input.photoId)).toBeNull();
      expect(await queuedKeys(tx, Object.values(photoKeys(s.visit, input.photoId)))).toHaveLength(
        2,
      );
    });
  });

  it("queues the files when the photo was removed while they were being stored", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const input = upload();
      s.storage.hooks.put = async (key) => {
        if (key.endsWith(".s.jpg"))
          await tx.visitPhoto.deleteMany({ where: { id: input.photoId } });
      };
      await expectMessage(
        uploadVisitPhoto(s.deps, managerJob, s.visit, input, NOW),
        PHOTO_MESSAGES.removed,
      );
      expect(await photoRow(tx, input.photoId)).toBeNull();
      expect(await queuedKeys(tx, Object.values(photoKeys(s.visit, input.photoId)))).toHaveLength(
        2,
      );
    });
  });
});

// --- removing and reading -----------------------------------------------------------------------

describe.skipIf(!dbTestsEnabled)("removing a photo", () => {
  it("deletes the row and queues both files, once", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      const id = await storedPhoto(tx, s.storage, s.visit);
      const since = new Date();
      await removePhoto(tx, field, s.visit, id, NOW);
      expect(await photoRow(tx, id)).toBeNull();
      const keys = photoKeys(s.visit, id);
      expect(await queuedKeys(tx, [keys.full, keys.small])).toHaveLength(2);
      // Queuing takes the keys' locks, so a deletion step working on them is waited for.
      expect(await keyFreeElsewhere(keys.full)).toBe(false);
      expect(await keyFreeElsewhere(keys.small)).toBe(false);
      const text = await auditText(tx, since);
      expect(text).toContain("visit.photo_removed");
      expect(text).not.toContain(MEMBER_NAME);
      expect(text).not.toContain("visits/");

      // Again: nothing to do, nothing written.
      await tx.visit.update({ where: { id: s.visit }, data: { updatedAt: UNTOUCHED } });
      const lines = await tx.auditLog.count({ where: { at: { gte: since } } });
      await removePhoto(tx, field, s.visit, id, NOW);
      expect(await tx.auditLog.count({ where: { at: { gte: since } } })).toBe(lines);
      const visit = await tx.visit.findUniqueOrThrow({ where: { id: s.visit } });
      expect(visit.updatedAt).toEqual(UNTOUCHED);
    });
  });

  it("leaves another job's photo alone", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const id = await storedPhoto(tx, s.storage, s.otherTeamVisit);
      await removePhoto(tx, managerJob, s.visit, id, NOW);
      expect(await photoRow(tx, id)).not.toBeNull();
      const field = await handOver(tx, s);
      await expectMessage(
        removePhoto(tx, field, s.otherTeamVisit, id, NOW),
        JOB_MESSAGES.jobNotFound,
      );
      expect(await photoRow(tx, id)).not.toBeNull();
    });
  });

  it("is refused once the job is completed or missed", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const id = await storedPhoto(tx, s.storage, s.visit);
      for (const [status, message] of [
        ["COMPLETED", JOB_MESSAGES.jobCompleted],
        ["MISSED", JOB_MESSAGES.jobClosed],
      ] as const) {
        await tx.visit.update({ where: { id: s.visit }, data: { status } });
        await expectMessage(removePhoto(tx, managerJob, s.visit, id, NOW), message);
        expect(await photoRow(tx, id)).not.toBeNull();
      }
    });
  });
});

describe.skipIf(!dbTestsEnabled)("reading a photo", () => {
  it("gives the small or full file to whoever may see the job", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      const id = await storedPhoto(tx, s.storage, s.visit);
      expect(await readPhoto(tx, s.storage, field, id, "small", NOW)).toEqual(
        new Uint8Array([2, 2]),
      );
      expect(await readPhoto(tx, s.storage, field, id, "full", NOW)).toEqual(
        new Uint8Array([1, 1, 1]),
      );
      // The office sees any day's photos, also once the job is completed.
      await tx.visit.update({
        where: { id: s.visit },
        data: { status: "COMPLETED", date: new Date("2099-01-04T00:00:00.000Z") },
      });
      expect(await readPhoto(tx, s.storage, staffJob(owner), id, "full", NOW)).toEqual(
        new Uint8Array([1, 1, 1]),
      );
    });
  });

  it("refuses another team's photo or an unknown one, and has nothing yet for an upload", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      const foreign = await storedPhoto(tx, s.storage, s.otherTeamVisit);
      await expectMessage(
        readPhoto(tx, s.storage, field, foreign, "small", NOW),
        JOB_MESSAGES.jobNotFound,
      );
      await expectMessage(
        readPhoto(tx, s.storage, field, randomUUID(), "small", NOW),
        JOB_MESSAGES.jobNotFound,
      );
      await expectMessage(
        readPhoto(tx, s.storage, managerJob, "x", "small", NOW),
        JOB_MESSAGES.jobNotFound,
      );
      const waiting = await storedPhoto(tx, s.storage, s.visit, { uploading: true });
      expect(await readPhoto(tx, s.storage, field, waiting, "small", NOW)).toBeNull();
    });
  });
});

describe.skipIf(!dbTestsEnabled)("reading a photo for the client's report", () => {
  it("serves a stored photo of a completed job with the right secret, and nothing else", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const stored = await storedPhoto(tx, s.storage, s.visit);
      const waiting = await storedPhoto(tx, s.storage, s.visit, { uploading: true });
      const read = (photoId: string, secret = SECRET) =>
        readPhotoForReport(tx, s.storage, { secret, photoId, size: "small" }, REPORT_ENV);

      expect(await read(stored)).toBeNull(); // the job is still in progress
      await tx.visit.update({ where: { id: s.visit }, data: { status: "COMPLETED" } });
      expect(await read(stored)).toEqual(new Uint8Array([2, 2]));
      expect(
        await readPhotoForReport(
          tx,
          s.storage,
          { secret: SECRET, photoId: stored, size: "full" },
          REPORT_ENV,
        ),
      ).toEqual(new Uint8Array([1, 1, 1]));
      expect(await read(stored, `${SECRET}0`)).toBeNull();
      expect(await read(waiting)).toBeNull();
      expect(await read(randomUUID())).toBeNull();

      // A not-done photo is never part of the report.
      const notDone = await storedPhoto(tx, s.storage, s.visit, { phase: "NOT_DONE" });
      expect(await read(notDone)).toBeNull();

      await tx.visit.update({ where: { id: s.visit }, data: { mediaRemovedAt: NOW } });
      expect(await read(stored)).toBeNull();
    });
  });
});
