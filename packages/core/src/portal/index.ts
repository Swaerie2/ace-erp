// The client portal's entry point: `@ace/core/portal`. Only the portal app imports from here.
// Functions exported here take a PortalScope (computed from the signed-in session), never a staff Actor,
// so they are deliberately NOT exported from the main `@ace/core` barrel.
export { CODE_TTL_MINUTES, MAX_CODE_ATTEMPTS } from "./codes";
export { getPortalBaseUrl, portalSignInUrl } from "./config";
export {
  PENDING_EMAIL_MAX_AGE_SECONDS,
  portalCookieNames,
  portalCookieOptions,
  type PortalCookieNames,
  type PortalCookieOptions,
} from "./cookies";
export { normaliseEmail } from "./email-address";
export { needsWelcome, type PortalScope, type ScopeContact } from "./scope";
export { assertEmailConfigured, sendEmail, type EmailMessage } from "./email/send";
export { paymentReportAlertEmail, signInCodeEmail, welcomeEmail } from "./email/templates";
export type { PortalStore } from "./store";
export {
  getPortalSession,
  requestSignInCode,
  signOut,
  verifySignInCode,
  type PortalSession,
  type RequestCodeOutcome,
  type SignInCodeMessage,
  type VerifyResult,
} from "./signin";
export { welcomeSchema, type WelcomeInput } from "./welcome-schema";
export { WELCOME_GONE, completeWelcome, getWelcomeStep, type WelcomeStep } from "./welcome";
export {
  acceptPortalQuote,
  declinePortalQuote,
  getPortalQuote,
  type PortalAcceptResult,
  type PortalDeclineResult,
  type PortalQuoteView,
} from "./quotes";
export {
  getPortalHome,
  type PortalCustomerGroup,
  type PortalHome,
  type PortalPropertyGroup,
  type PortalQuoteState,
  type PortalQuoteSummary,
} from "./home";
export {
  PORTAL_INVOICES_PER_PAGE,
  getPortalInvoice,
  getPortalStatement,
  listPortalInvoices,
  listPortalStatementCustomers,
  type PortalInvoiceGroup,
  type PortalInvoiceList,
  type PortalInvoiceRow,
  type PortalInvoiceStatus,
  type PortalInvoiceView,
  type PortalStatement,
  type PortalStatementCustomer,
} from "./invoices";
// Private invoice links take no scope: the unguessable token is the authority (see invoice-link.ts).
export {
  getInvoiceViaLink,
  recordInvoiceLinkView,
  resolveInvoiceLink,
  type InvoiceLinkView,
} from "./invoice-link";
// Private job report links take no scope either: the token is the authority (see report-link.ts).
export {
  checkReportPhotoViaLink,
  getReportViaLink,
  recordReportLinkView,
  type ReportLinkView,
} from "./report-link";
// Proof of service for signed-in people (Module 6b): scope-based, finished jobs only (see proof.ts).
export {
  checkPortalReportPhoto,
  getPortalReport,
  hasPortalProperties,
  listPortalPropertyJobs,
  listPortalProof,
  type PortalPropertyJobs,
} from "./proof";
export {
  PROOF_JOBS_PER_PAGE,
  PROOF_JOBS_PER_PROPERTY,
  proofDayLabel,
  type PortalProof,
  type ProofCustomerGroup,
  type ProofJob,
  type ProofProperty,
} from "./proof-view";
export type { PortalReportView } from "./report-read";
// Fetching report photos from the staff app with the shared secret; the caller checks the link first.
export {
  REPORT_MEDIA_TIMEOUT_MS,
  REPORT_PDF_DEADLINE_MS,
  REPORT_PDF_FETCHES,
  fetchPhotosInBatches,
  fetchReportMedia,
  fetchReportMediaBytes,
  reportMediaSize,
  type ReportMediaFetch,
  type ReportMediaResult,
  type ReportMediaSize,
} from "./report-media";
export { REPORT_PAYMENT_MESSAGES, reportPayment, type ReportPaymentResult } from "./report-payment";
export { reportPaymentInputFromForm, type ReportPaymentInput } from "../invoices/schemas";
export { grantPortalAccess, type InviteDeps, type TxRunner } from "./access";
export { getLogoForClientPdf, getLogoVersionForClient } from "./logo";
