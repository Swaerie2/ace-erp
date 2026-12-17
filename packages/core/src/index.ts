export { getDb } from "./db";
export * from "./portal-db";
export type { Db } from "./db";
export { getDatabaseUrl, requireEnv } from "./env";
export { getPortalBaseUrl, portalSignInUrl } from "./portal/config";
export { sendEmail, type EmailAttachment, type EmailMessage } from "./portal/email/send";
export {
  INVOICE_SUBJECT,
  INVOICES_SUBJECT,
  JOB_REPORT_PDF_NAME,
  JOB_REPORT_SUBJECT,
  invoiceEmail,
  signInCodeEmail,
  welcomeEmail,
} from "./portal/email/templates";
export {
  HIERARCHY_MESSAGES,
  clearManagedBy,
  getCustomerHierarchy,
  searchAgencies,
  setBillsToManager,
  setManagedBy,
  type AgencyOption,
  type CustomerHierarchy,
  type HierarchyMessageKey,
} from "./portal/hierarchy";
export {
  PORTAL_ACCESS_MESSAGES,
  grantPortalAccess,
  inviteContact,
  removeContactAccess,
  // Staff-side only: call only after requireStaff / a role check.
  sendWelcomeEmails,
  type InviteDeps,
  type PortalInvite,
  type TxRunner,
} from "./portal/access";
export * from "./routes";
export * from "./attendance";
export * from "./wages";
export * from "./commission";
export * from "./reports";
export * from "./export";
export * from "./expenses";
export * from "./agreements";
export { recordAudit } from "./audit";
export type { AuditEntry } from "./audit";
export { computeTotals, formatZAR, randToCents, sumCents } from "./money";
export type { Cents, Totals, VatSettings } from "./money";
export { getSupabaseAdmin } from "./supabase-admin";
export { createStaffUser, createStaffInput, MIN_PASSWORD_LENGTH } from "./staff";
export type { CreateStaffInput } from "./staff";
export { AuditActorType, StaffRole } from "./generated/prisma/enums";
export * from "./customers";
export * from "./services";
export * from "./quotes";
export * from "./invoices";
export * from "./jobs";
export * from "./company";
