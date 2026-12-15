import { recordAudit, staffParty } from "../audit";
import type { Actor } from "../customers/access";
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";

/** What the wages functions need. Works with the normal connection or a transaction. */
export type WagesStore = Pick<
  Db,
  | "workerRate"
  | "paySheet"
  | "paySheetLine"
  | "payAdjustment"
  | "attendance"
  | "teamMember"
  | "wagesSettings"
  | "auditLog"
  | "$executeRaw"
>;

/**
 * An audit line for wages. `after` holds ids, dates, fixed words and counts only: never an amount, a note or
 * a name. (The reopen reason is the one text the spec asks to keep.)
 */
export async function logWagesEvent(
  store: Pick<Db, "auditLog">,
  actor: Actor,
  action: string,
  entityType: string,
  entityId: string,
  after?: Prisma.InputJsonObject,
): Promise<void> {
  const party = staffParty(actor);
  await recordAudit(store, {
    actorType: party.actorType,
    ...(party.actorId ? { actorId: party.actorId } : {}),
    action,
    entityType,
    entityId,
    ...(after !== undefined ? { after } : {}),
    ...(party.ip ? { ip: party.ip } : {}),
    ...(party.userAgent ? { userAgent: party.userAgent } : {}),
  });
}
