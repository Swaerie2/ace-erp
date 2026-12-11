import type { Db } from "../db";

/**
 * Everything the portal-facing functions may touch. Works with `getPortalDb()` (the `ace_portal` login in
 * production) or a transaction. Every call through it names its columns: the role has column grants only,
 * and a Prisma `create` or `update` without a `select` asks for every column back and is refused.
 */
export type PortalStore = Pick<
  Db,
  | "contact"
  | "customer"
  | "property"
  | "quote"
  | "quoteLine"
  | "quoteScopeItem"
  | "quoteWording"
  | "invoice"
  | "invoiceLine"
  | "payment"
  | "paymentAllocation"
  | "paymentReport"
  | "invoiceLink"
  | "invoiceSettings"
  | "companyLogo"
  | "auditLog"
  | "publicLinkHit"
  | "portalCode"
  | "portalSession"
  | "reportLink"
  | "visit"
  | "visitItem"
  | "visitPhoto"
  | "visitSignOff"
  | "visitUnitNote"
  | "visitCorrection"
  | "propertyUnit"
  | "$queryRaw"
>;
