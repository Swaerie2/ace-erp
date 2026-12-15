// Made-up rows for the attendance tests, written inside the test's rolled-back transaction.

import type { Prisma } from "../generated/prisma/client";
import { makeMember, makeTeam } from "../jobs/test-helpers";
import { hashPin } from "./pin";

type Tx = Prisma.TransactionClient;

/** 07:00 on Monday 2 March 2099 in South Africa (05:00 UTC). */
export const FIXED_NOW = new Date("2099-03-02T05:00:00.000Z");
export const FIXED_DAY = "2099-03-02";

/** A made-up worker with a PIN, in a made-up team. */
export async function makeWorker(
  tx: Tx,
  opts: { pin?: string | null; teamId?: string; archived?: boolean } = {},
): Promise<{ memberId: string; teamId: string }> {
  const teamId = opts.teamId ?? (await makeTeam(tx));
  const memberId = await makeMember(tx, teamId, opts.archived ? { archived: true } : {});
  const pin = opts.pin === undefined ? "1234" : opts.pin;
  if (pin !== null) {
    const { hash, salt } = hashPin(pin);
    await tx.teamMember.update({
      where: { id: memberId },
      data: { pinHash: hash, pinSalt: salt, pinSetAt: FIXED_NOW },
      select: { id: true },
    });
  }
  return { memberId, teamId };
}

const word = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff];
const segment = (marker: number, payload: number[]): number[] => [
  0xff,
  marker,
  ...word(payload.length + 2),
  ...payload,
];

/** A tiny hand-built JPEG (real markers, made-up picture data) that `cleanJpeg` accepts. */
export function tinyJpeg(): Uint8Array {
  const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
  const jfif = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const dqt = segment(0xdb, [0, ...new Array<number>(64).fill(1)]);
  const frame = segment(0xc0, [8, ...word(480), ...word(640), 1, 1, 0x11, 0]);
  const dht = segment(0xc4, [0, 1, ...new Array<number>(15).fill(0), 0]);
  const dri = segment(0xdd, [0, 4]);
  const sos = segment(0xda, [1, 1, 0, 0, 63, 0]);
  const data = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78];
  return new Uint8Array([
    0xff,
    0xd8,
    ...jfif,
    ...dqt,
    ...frame,
    ...dht,
    ...dri,
    ...sos,
    ...data,
    0xff,
    0xd9,
  ]);
}
