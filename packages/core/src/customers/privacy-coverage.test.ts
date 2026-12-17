import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";

/**
 * POPIA guard. Every column on the customer, contact and property tables must be classified here
 * as either wiped by `anonymiseCustomer` ("scrubbed") or deliberately left alone ("kept", with the
 * reason). Adding a column to the schema makes this test fail until someone decides which it is,
 * and, for "scrubbed", updates `anonymiseCustomer` (privacy.db.test.ts then proves it is gone).
 */
type Rule = "scrubbed" | `kept: ${string}`;

const CUSTOMER: Record<string, Rule> = {
  id: "kept: identifier",
  number: "kept: customer number, needed so old invoices still match",
  type: "kept: enum (person or company)",
  displayName: "scrubbed",
  companyName: "scrubbed",
  registrationNumber: "scrubbed",
  status: "kept: enum, set to ARCHIVED by the scrub",
  statusBeforeArchive: "scrubbed",
  billingLine1: "scrubbed",
  billingLine2: "scrubbed",
  billingSuburb: "scrubbed",
  billingCity: "scrubbed",
  billingPostalCode: "scrubbed",
  source: "kept: enum (referral, google...), not personal",
  sourceNote: "scrubbed",
  notes: "scrubbed",
  consentAt: "scrubbed",
  consentSource: "scrubbed",
  consentNote: "scrubbed",
  managedById: "scrubbed",
  billsToManager: "kept: yes/no setting, who bills go to",
  billingTiming: "kept: enum (pre or post billing), not personal",
  broughtById:
    "kept: staff id of who brought the client in (commission), a staff fact and not personal data about the client",
  archivedAt: "kept: timestamp",
  anonymisedAt: "kept: timestamp, set by the scrub itself",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const CONTACT: Record<string, Rule> = {
  id: "kept: identifier",
  customerId: "kept: identifier",
  name: "scrubbed",
  role: "scrubbed",
  email: "scrubbed",
  phone: "scrubbed",
  receivesQuotes: "kept: yes/no setting",
  receivesInvoices: "kept: yes/no setting",
  receivesJobReports: "kept: yes/no setting",
  portalAccess: "scrubbed",
  portalInvitedAt: "scrubbed",
  portalWelcomedAt: "scrubbed",
  lastSignedInAt: "scrubbed",
  whatsappOk:
    "kept: yes/no setting, says nothing about who the person is once the name and phone are gone",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const PROPERTY: Record<string, Rule> = {
  id: "kept: identifier",
  customerId: "kept: identifier",
  label: "scrubbed",
  addressLine1: "scrubbed",
  addressLine2: "scrubbed",
  suburb: "scrubbed",
  city: "scrubbed",
  postalCode: "scrubbed",
  mapUrl: "scrubbed",
  accessNotes: "scrubbed",
  lawnSizeSqm: "kept: a measurement, not personal once the address is gone",
  grassType: "scrubbed",
  hasIrrigation: "kept: yes/no fact about the lawn",
  isComplex: "kept: yes/no fact about the property, says nothing about who lives there",
  terrainNotes: "scrubbed",
  frequency: "kept: enum (weekly, monthly...)",
  preferredDay: "kept: day of the week, not personal",
  latitude: "scrubbed",
  longitude: "scrubbed",
  locationStatus: "kept: enum, set back to NONE by the scrub",
  locatedAt: "scrubbed",
  allowedWeekdays: "kept: days of the week, not personal",
  windowStartMinute: "kept: a time of day, not personal",
  windowEndMinute: "kept: a time of day, not personal",
  archivedAt: "kept: timestamp",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const QUOTE: Record<string, Rule> = {
  id: "kept: identifier",
  customerId: "kept: identifier",
  propertyId: "kept: identifier",
  status: "kept: enum, not personal",
  numberYear: "kept: part of the quote reference",
  numberSeq: "kept: part of the quote reference",
  revision: "kept: whole number",
  revisionOfId: "kept: identifier",
  draftVersion: "kept: whole number",
  validUntil: "kept: date the quote was valid until",
  internalNote: "scrubbed",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
  issuedAt: "kept: timestamp",
  issuedById: "kept: staff id, not about the customer",
  sentAt: "kept: timestamp",
  sentMethod: "kept: enum (whatsapp, email...)",
  recipientName: "scrubbed",
  recipientEmail: "scrubbed",
  recipientPhone: "scrubbed",
  siteLabel: "scrubbed",
  siteAddress: "scrubbed",
  wordingSnapshot: "kept: ACE's own standard wording, no customer details",
  contentHash: "kept: fingerprint, cannot be turned back into the content",
  acceptedAt: "kept: timestamp",
  acceptedMethod: "kept: enum (whatsapp, phone...)",
  acceptedByName: "scrubbed",
  acceptedStartDate: "kept: date the service started",
  acceptanceNote: "scrubbed",
  acceptedByStaffId: "kept: staff id, not about the customer",
  acceptedIp: "scrubbed",
  acceptedUserAgent: "scrubbed",
  declinedAt: "kept: timestamp",
  declineReason: "scrubbed",
  withdrawnAt: "kept: timestamp",
  reversedAt: "kept: timestamp",
  reversalNote: "scrubbed",
  agreementEndedAt: "kept: timestamp",
  agreementReplacedById: "kept: identifier",
  importedAt: "kept: timestamp",
  billFromMonth: "kept: the first month this system invoices",
  linkToken: "scrubbed",
  linkCreatedAt: "kept: timestamp",
  firstViewedAt: "kept: timestamp",
  lastViewedAt: "kept: timestamp",
  declinedByClient: "kept: yes/no, who declined",
  acceptedByContactId: "kept: identifier (the contact row itself is scrubbed)",
};

const QUOTE_SCOPE_ITEM: Record<string, Rule> = {
  id: "kept: identifier",
  quoteId: "kept: identifier",
  serviceId: "kept: identifier",
  sortOrder: "kept: whole number",
  included: "kept: yes/no setting",
  name: "kept: service name from the catalogue, not personal",
  description: "kept: service wording from the catalogue, not personal",
  kind: "kept: enum (core or optional extra)",
};

const QUOTE_LINE: Record<string, Rule> = {
  id: "kept: identifier",
  quoteId: "kept: identifier",
  sortOrder: "kept: whole number",
  lineKind: "kept: enum, not personal",
  billing: "kept: enum (monthly or once-off)",
  frequency: "kept: enum (weekly...)",
  description: "kept: price line wording written by staff, no personal details by design",
  amountCents: "kept: money, old invoices must still add up",
  chosen: "kept: yes/no, which add-on the client took",
};

// Sign-in rows are deleted outright (not scrubbed in place) when access is removed or the customer is
// anonymised; "scrubbed" here means the email goes with the row.
const PORTAL_CODE: Record<string, Rule> = {
  id: "kept: identifier",
  email: "scrubbed",
  codeHash: "kept: one-way hash of a short-lived code, deleted with the row",
  salt: "kept: random salt, not personal",
  expiresAt: "kept: timestamp",
  attempts: "kept: whole number",
  usedAt: "kept: timestamp",
  createdAt: "kept: timestamp",
};

const PORTAL_SESSION: Record<string, Rule> = {
  id: "kept: identifier",
  tokenHash: "kept: one-way hash of a random value, deleted with the row",
  email: "scrubbed",
  createdAt: "kept: timestamp",
  lastSeenAt: "kept: timestamp",
  expiresAt: "kept: timestamp",
  absoluteExpiresAt: "kept: timestamp",
};

// Module 5. Financial records are kept on anonymise (numbers, dates, amounts, allocations); the frozen
// recipient, typed references, notes and reasons are scrubbed, and line wording is replaced by a fixed word.
const INVOICE: Record<string, Rule> = {
  id: "kept: identifier",
  customerId: "kept: identifier",
  billToCustomerId: "kept: identifier",
  kind: "kept: enum (monthly or once-off)",
  serviceMonth: "kept: month the service was for",
  status: "kept: enum, not personal",
  numberYear: "kept: part of the invoice number",
  numberSeq: "kept: part of the invoice number",
  dueDate: "kept: date the invoice was due",
  issuedAt: "kept: timestamp",
  issuedById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  createdById: "kept: staff id, not about the customer",
  draftVersion: "kept: whole number",
  sourceQuoteId: "kept: identifier",
  totalCents: "kept: money, the accounts must still add up",
  recipientName: "scrubbed",
  recipientAddress: "scrubbed",
  bankSnapshot: "kept: ACE's own bank and business details, nothing about the customer",
  contentHash: "kept: fingerprint, cannot be turned back into the content",
  emailStatus: "kept: enum (none, sent, failed)",
  emailedAt: "kept: timestamp",
  voidedAt: "kept: timestamp",
  voidReason: "scrubbed",
  voidedById: "kept: staff id, not about the customer",
};

const INVOICE_LINE: Record<string, Rule> = {
  id: "kept: identifier",
  invoiceId: "kept: identifier",
  sortOrder: "kept: whole number",
  propertyId: "kept: identifier (the property row itself is scrubbed)",
  kind: "kept: enum (service, late fee...)",
  description: "scrubbed",
  amountCents: "kept: money, the accounts must still add up",
  sourceQuoteLineId: "kept: identifier",
  forInvoiceId: "kept: identifier",
};

const PAYMENT: Record<string, Rule> = {
  id: "kept: identifier",
  payerCustomerId: "kept: identifier",
  receivedOn: "kept: date the money arrived",
  amountCents: "kept: money, the accounts must still add up",
  reference: "scrubbed",
  note: "scrubbed",
  recordedById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  voidedAt: "kept: timestamp",
  voidReason: "scrubbed",
  voidedById: "kept: staff id, not about the customer",
};

const PAYMENT_ALLOCATION: Record<string, Rule> = {
  id: "kept: identifier",
  paymentId: "kept: identifier",
  invoiceId: "kept: identifier",
  amountCents: "kept: money, the accounts must still add up",
};

const PAYMENT_REPORT: Record<string, Rule> = {
  id: "kept: identifier",
  invoiceId: "kept: identifier",
  reportedByContactId: "kept: identifier (the contact row itself is scrubbed)",
  paidOn: "kept: date the client said they paid",
  reference: "scrubbed",
  status: "kept: enum (waiting, confirmed, dismissed)",
  createdAt: "kept: timestamp",
  resolvedAt: "kept: timestamp",
  resolvedById: "kept: staff id, not about the customer",
};

// ACE's own settings and counters: nothing about any customer.
const INVOICE_SETTINGS: Record<string, Rule> = {
  id: "kept: fixed singleton key",
  bankName: "kept: ACE's own bank details",
  accountHolder: "kept: ACE's own bank details",
  accountNumber: "kept: ACE's own bank details",
  branchCode: "kept: ACE's own bank details",
  accountType: "kept: ACE's own bank details",
  onceOffDueDays: "kept: whole number setting",
  lateFeeCents: "kept: money setting",
  alertEmail: "kept: ACE's own staff address for payment alerts, not a customer's",
  updatedAt: "kept: timestamp",
  updatedById: "kept: staff id, not about the customer",
};

// Module 5b: a private invoice link. The row itself holds no personal data (a hash, dates and a staff id), but it
// identifies a person's invoice, so anonymiseCustomer deletes the links of the customer's invoices outright.
const INVOICE_LINK: Record<string, Rule> = {
  id: "kept: identifier",
  invoiceId: "kept: identifier",
  tokenHash: "scrubbed",
  expiresAt: "kept: timestamp",
  revokedAt: "kept: timestamp",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  firstViewedAt: "kept: timestamp",
  lastViewedAt: "kept: timestamp",
};

const INVOICE_COUNTER: Record<string, Rule> = {
  year: "kept: year number",
  lastSeq: "kept: whole number",
};

// Module 6: jobs. On anonymise the customer's rounds are ended, and what staff typed or the client signed is
// wiped; visit dates, times and statuses stay. Photo, sign-off, correction, unit note and report link rows are
// deleted outright, so their "kept" columns go with the row; "scrubbed" marks the typed or identifying values.
const TEAM: Record<string, Rule> = {
  id: "kept: identifier",
  name: "kept: ACE's own team name, nothing about any customer",
  archivedAt: "kept: timestamp",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const TEAM_MEMBER: Record<string, Rule> = {
  id: "kept: identifier",
  teamId: "kept: identifier",
  name: "kept: ACE's own team member, not customer data",
  staffUserId: "kept: staff id, not about the customer",
  archivedAt: "kept: timestamp",
  pinHash: "kept: staff data about a worker, never a customer's (salted hash)",
  pinSalt: "kept: staff data about a worker, never a customer's",
  pinSetAt: "kept: timestamp",
  pinFailures: "kept: whole number",
  pinLockedUntil: "kept: timestamp",
  jobTitle: "kept: ACE's own worker, not customer data",
  createdAt: "kept: timestamp",
};

const PROPERTY_UNIT: Record<string, Rule> = {
  id: "kept: identifier",
  propertyId: "kept: identifier",
  label: "scrubbed",
  archivedAt: "kept: timestamp, set by the scrub itself",
  createdAt: "kept: timestamp",
};

const ROUND: Record<string, Rule> = {
  id: "kept: identifier",
  propertyId: "kept: identifier (the property row itself is scrubbed)",
  teamId: "kept: identifier",
  name: "scrubbed",
  frequency: "kept: enum (weekly, monthly...)",
  startDate: "kept: date the round started",
  dayPosition: "kept: whole number, order in the team's day",
  allTeams: "kept: yes or no setting about the work, not about the customer",
  bakkieStays: "kept: yes or no setting about the work, not about the customer",
  endedAt: "kept: timestamp, set by the scrub itself",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const ROUTE_MOVE: Record<string, Rule> = {
  id: "kept: identifier",
  roundId: "kept: identifier (the round row itself is scrubbed)",
  status: "kept: enum (suggested, agreed...)",
  fromTeamId: "kept: identifier",
  fromWeekday: "kept: weekday name, about the work, not the customer",
  toTeamId: "kept: identifier",
  toWeekday: "kept: weekday name, about the work, not the customer",
  savedMinutes: "kept: number, weekly driving minutes",
  scoreGain: "kept: number, minutes a week",
  teamsBefore: "kept: JSON of team ids and numbers only",
  teamsAfter: "kept: JSON of team ids and numbers only",
  newPosition: "kept: whole number, order in the team's day",
  roundUpdatedAt: "kept: timestamp",
  note: "scrubbed",
  effectiveDate: "kept: date the change starts",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  discussedById: "kept: staff id, not about the customer",
  discussedAt: "kept: timestamp",
  agreedById: "kept: staff id, not about the customer",
  agreedAt: "kept: timestamp",
  appliedById: "kept: staff id, not about the customer",
  appliedAt: "kept: timestamp",
  declinedById: "kept: staff id, not about the customer",
  declinedAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const ROUND_ITEM: Record<string, Rule> = {
  id: "kept: identifier",
  roundId: "kept: identifier",
  sortOrder: "kept: whole number",
  description: "scrubbed",
};

const VISIT: Record<string, Rule> = {
  id: "kept: identifier",
  propertyId: "kept: identifier (the property row itself is scrubbed)",
  teamId: "kept: identifier",
  date: "kept: date of the visit",
  position: "kept: whole number, order in the team's day",
  status: "kept: enum, not personal",
  source: "kept: enum (round, extra or reschedule)",
  adjusted: "kept: yes/no, was it moved or skipped by hand",
  sourceQuoteId: "kept: identifier",
  rescheduledFromId: "kept: identifier",
  arrivedAt: "kept: timestamp",
  completedAt: "kept: timestamp",
  note: "scrubbed",
  notDoneReason: "kept: enum (rain, locked gate...)",
  notDoneNote: "scrubbed",
  siteNoSignReason: "kept: enum (nobody on site or declined)",
  mediaRemovedAt: "kept: timestamp",
  reportStatus: "kept: enum (not sent, sent, failed...)",
  reportSentAt: "kept: timestamp",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const VISIT_ROUND: Record<string, Rule> = {
  id: "kept: identifier",
  visitId: "kept: identifier",
  roundId: "kept: identifier",
  roundDate: "kept: date the round fell on",
};

const VISIT_ITEM: Record<string, Rule> = {
  id: "kept: identifier",
  visitId: "kept: identifier",
  roundId: "kept: identifier",
  sortOrder: "kept: whole number",
  description: "scrubbed",
  done: "kept: yes/no, was the work done",
  undoneReason: "scrubbed",
};

const VISIT_PHOTO: Record<string, Rule> = {
  id: "kept: identifier",
  visitId: "kept: identifier",
  unitId: "kept: identifier",
  phase: "kept: enum (before, after, not done)",
  state: "kept: enum (uploading or stored)",
  byteSize: "kept: whole number, size of the picture",
  thumbSize: "kept: whole number, size of the small picture",
  width: "kept: whole number, picture width",
  height: "kept: whole number, picture height",
  createdAt: "kept: timestamp",
};

const VISIT_UNIT_NOTE: Record<string, Rule> = {
  id: "kept: identifier",
  visitId: "kept: identifier",
  unitId: "kept: identifier",
  reason: "scrubbed",
};

const VISIT_SIGN_OFF: Record<string, Rule> = {
  id: "kept: identifier",
  visitId: "kept: identifier",
  kind: "kept: enum (team or site)",
  name: "scrubbed",
  strokes: "scrubbed",
  createdAt: "kept: timestamp",
};

const VISIT_CORRECTION: Record<string, Rule> = {
  id: "kept: identifier",
  visitId: "kept: identifier",
  text: "scrubbed",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
};

// Like an invoice link: a hash, dates and a staff id, but it identifies a person's job report.
const REPORT_LINK: Record<string, Rule> = {
  id: "kept: identifier",
  visitId: "kept: identifier",
  tokenHash: "scrubbed",
  expiresAt: "kept: timestamp",
  revokedAt: "kept: timestamp",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  firstViewedAt: "kept: timestamp",
  lastViewedAt: "kept: timestamp",
};

// ACE's own hand-overs of a phone to a team: nothing about any customer.
const FIELD_SESSION: Record<string, Rule> = {
  id: "kept: identifier",
  tokenHash: "kept: one-way hash of a random value, for an ACE team's phone",
  teamId: "kept: identifier",
  memberId: "kept: identifier",
  date: "kept: date the hand-over was for",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  expiresAt: "kept: timestamp",
  endedAt: "kept: timestamp",
};

const STORAGE_DELETION: Record<string, Rule> = {
  id: "kept: identifier",
  objectKey: "kept: file name built only from record ids, waiting to be deleted",
  createdAt: "kept: timestamp",
};

const JOB_SETTINGS: Record<string, Rule> = {
  id: "kept: fixed singleton key",
  photoRetentionMonths: "kept: whole number setting",
  lastCleanupAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
  updatedById: "kept: staff id, not about the customer",
};

// Module 8: attendance. Staff data about ACE's own workers (time, place, selfie state), never a customer's.
const ATTENDANCE: Record<string, Rule> = {
  id: "kept: identifier",
  memberId: "kept: identifier",
  date: "kept: date the worker worked",
  teamId: "kept: identifier",
  source: "kept: enum (checked in or added by staff), staff data about a worker",
  dayPart: "kept: enum (full or half day), staff data about a worker",
  checkInAt: "kept: timestamp",
  checkInLat: "kept: staff data about a worker (where they checked in), never a customer's",
  checkInLng: "kept: staff data about a worker (where they checked in), never a customer's",
  checkInAccuracy: "kept: whole number, how exact the phone's location was",
  locationMissing: "kept: yes/no, staff data about a worker",
  photoState: "kept: staff data about a worker (selfie state), never a customer's",
  checkOutAt: "kept: timestamp",
  checkOutKind: "kept: enum (all done or manual), staff data about a worker",
  checkOutLat: "kept: staff data about a worker (where they signed out), never a customer's",
  checkOutLng: "kept: staff data about a worker (where they signed out), never a customer's",
  checkOutPlace: "kept: staff data about a worker (place typed by the manager), never a customer's",
  checkOutReason:
    "kept: staff data about a worker (reason typed by the manager), never a customer's",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const ATTENDANCE_CORRECTION: Record<string, Rule> = {
  id: "kept: identifier",
  attendanceId: "kept: identifier",
  byId: "kept: staff id, not about the customer",
  at: "kept: timestamp",
  note: "kept: staff data about a worker's day, never a customer's",
  before: "kept: JSON of changed day fields, staff data only",
  after: "kept: JSON of changed day fields, staff data only",
};

const WAGES_SETTINGS: Record<string, Rule> = {
  id: "kept: fixed singleton key",
  photoRetentionMonths: "kept: whole number setting",
  uifEmployeeBps: "kept: whole number setting",
  uifEmployerBps: "kept: whole number setting",
  uifReference: "kept: ACE's own UIF registration reference, a business setting",
  managerMonthlyBps: "kept: whole number setting",
  ownerFirstInvoiceBps: "kept: whole number setting",
  onceOffBps: "kept: whole number setting",
  firstYearMonths: "kept: whole number setting",
  commissionManagerId: "kept: staff id of the manager who earns commission, a business setting",
  commissionStartsOn: "kept: date commission starts counting, a business setting",
  lastCleanupAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
  updatedById: "kept: staff id, not about the customer",
};

// Module 8b: wages. Staff pay data about ACE's own workers, never a customer's.
const WORKER_RATE: Record<string, Rule> = {
  id: "kept: identifier",
  memberId: "kept: identifier",
  effectiveFrom: "kept: date the rate starts, staff pay data",
  dayRateCents: "kept: staff pay data about a worker, never a customer's",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const PAY_SHEET: Record<string, Rule> = {
  id: "kept: identifier",
  periodStart: "kept: first day of the pay period",
  periodEnd: "kept: last day of the pay period",
  payDate: "kept: date the workers are paid",
  status: "kept: enum (draft, approved, paid)",
  approvedAt: "kept: timestamp",
  approvedById: "kept: staff id, not about the customer",
  paidOn: "kept: date the sheet was paid",
  paidById: "kept: staff id, not about the customer",
  uifEmployeeBps: "kept: whole number, the UIF percentage frozen at approval",
  uifEmployerBps: "kept: whole number, the UIF percentage frozen at approval",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const PAY_SHEET_LINE: Record<string, Rule> = {
  id: "kept: identifier",
  sheetId: "kept: identifier",
  memberId: "kept: identifier",
  workerName: "kept: a worker's name as printed on payslips, staff data, never a customer's",
  jobTitle: "kept: staff data about a worker, never a customer's",
  fullDays: "kept: whole number, staff pay data",
  halfDays: "kept: whole number, staff pay data",
  dayDetail: "kept: JSON of days and rates, staff pay data about a worker",
  daysPayCents: "kept: staff pay data about a worker, never a customer's",
  extraGrossCents: "kept: staff pay data about a worker, never a customer's",
  grossCents: "kept: staff pay data about a worker, never a customer's",
  uifEmployeeCents: "kept: staff pay data about a worker, never a customer's",
  uifEmployerCents: "kept: staff pay data about a worker, never a customer's",
  deductionsCents: "kept: staff pay data about a worker, never a customer's",
  netCents: "kept: staff pay data about a worker, never a customer's",
  createdAt: "kept: timestamp",
};

const PAY_ADJUSTMENT: Record<string, Rule> = {
  id: "kept: identifier",
  sheetId: "kept: identifier",
  memberId: "kept: identifier",
  kind: "kept: enum (bonus, paid time off, advance, loan repayment, fine)",
  amountCents: "kept: staff pay data about a worker, never a customer's",
  note: "kept: staff pay data (a note typed by the owner), never a customer's",
  createdById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
};

// Module 8c: commission. Staff pay data about the manager; it names a customer only through ids.
const COMMISSION_STATEMENT: Record<string, Rule> = {
  id: "kept: identifier",
  staffUserId: "kept: staff id of the earner, not about the customer",
  month: "kept: first day of the month the statement is for",
  payDate: "kept: date the commission is paid",
  status: "kept: enum (draft, approved, paid)",
  approvedAt: "kept: timestamp",
  approvedById: "kept: staff id, not about the customer",
  paidOn: "kept: date the statement was paid",
  paidById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const COMMISSION_LINE: Record<string, Rule> = {
  id: "kept: identifier",
  statementId: "kept: identifier",
  rule: "kept: enum (which commission rule applied)",
  paymentAllocationId: "kept: identifier of the payment part, no name or contact detail",
  customerId: "kept: identifier, the name is read from the customer at display time",
  invoiceId: "kept: identifier",
  receivedOn: "kept: date a payment was received",
  allocatedCents: "kept: money amount, staff pay data",
  baseCents: "kept: money amount, staff pay data",
  rateBps: "kept: whole number, the rate that applied",
  commissionCents: "kept: money amount, staff pay data",
  reversesLineId: "kept: identifier",
  createdAt: "kept: timestamp",
};

// Module 10a: expenses. Business costs; they never name or point at a customer.
const EXPENSE_CATEGORY: Record<string, Rule> = {
  id: "kept: identifier",
  name: "kept: category word chosen by the owner, not personal",
  slipRequired: "kept: yes/no setting",
  asksLitres: "kept: yes/no setting",
  active: "kept: yes/no setting",
  sortOrder: "kept: whole number for display order",
  createdAt: "kept: timestamp",
};

const EXPENSE: Record<string, Rule> = {
  id: "kept: identifier",
  categoryId: "kept: identifier",
  amountCents: "kept: money amount, a business cost",
  spentOn: "kept: date of a business cost",
  supplier: "kept: the shop or business paid, never a customer",
  paidWith: "kept: enum (cash, card, EFT)",
  litresMilli: "kept: whole number, fuel litres",
  note: "kept: staff note about a business cost, never about a customer",
  slipKey: "kept: storage key built from identifiers only",
  slipAddedAt: "kept: timestamp",
  source: "kept: enum (by hand or monthly)",
  monthlyExpenseId: "kept: identifier",
  forMonth: "kept: first day of the month a monthly row is for",
  loggedById: "kept: staff id, not about a customer",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
  voidedAt: "kept: timestamp",
  voidReason: "kept: staff reason for voiding a business cost",
  voidedById: "kept: staff id, not about a customer",
};

const MONTHLY_EXPENSE: Record<string, Rule> = {
  id: "kept: identifier",
  name: "kept: name of a fixed business cost",
  supplier: "kept: the business paid, never a customer",
  categoryId: "kept: identifier",
  amountCents: "kept: money amount, a business cost",
  paidWith: "kept: enum (cash, card, EFT)",
  dayOfMonth: "kept: whole number, the day it goes off",
  startsMonth: "kept: first day of the first month",
  endsMonth: "kept: first day of the last month",
  active: "kept: yes/no setting",
  note: "kept: staff note about a business cost, never about a customer",
  createdById: "kept: staff id, not about a customer",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

// The company logo: ACE's own image, nothing about any customer.
const COMPANY_LOGO: Record<string, Rule> = {
  id: "kept: fixed singleton key",
  data: "kept: ACE's own logo image, nothing about any customer",
  contentType: "kept: image type (png or jpeg)",
  byteSize: "kept: whole number, size of the image",
  updatedAt: "kept: timestamp",
  updatedById: "kept: staff id, not about the customer",
};

function check(name: string, columns: Record<string, string>, table: Record<string, Rule>) {
  describe(name, () => {
    const actual = Object.values(columns).sort();
    it("classifies every column in the schema (add new columns to the table above)", () => {
      expect(Object.keys(table).sort()).toEqual(actual);
    });
    it("gives every kept column a reason", () => {
      for (const [column, rule] of Object.entries(table)) {
        expect(rule === "scrubbed" || /^kept: .{5,}/.test(rule), column).toBe(true);
      }
    });
  });
}

describe("personal data coverage", () => {
  check("customers", Prisma.CustomerScalarFieldEnum, CUSTOMER);
  check("contacts", Prisma.ContactScalarFieldEnum, CONTACT);
  check("properties", Prisma.PropertyScalarFieldEnum, PROPERTY);
  check("quotes", Prisma.QuoteScalarFieldEnum, QUOTE);
  check("quote scope items", Prisma.QuoteScopeItemScalarFieldEnum, QUOTE_SCOPE_ITEM);
  check("quote lines", Prisma.QuoteLineScalarFieldEnum, QUOTE_LINE);
  check("portal codes", Prisma.PortalCodeScalarFieldEnum, PORTAL_CODE);
  check("portal sessions", Prisma.PortalSessionScalarFieldEnum, PORTAL_SESSION);
  check("invoices", Prisma.InvoiceScalarFieldEnum, INVOICE);
  check("invoice lines", Prisma.InvoiceLineScalarFieldEnum, INVOICE_LINE);
  check("payments", Prisma.PaymentScalarFieldEnum, PAYMENT);
  check("payment allocations", Prisma.PaymentAllocationScalarFieldEnum, PAYMENT_ALLOCATION);
  check("payment reports", Prisma.PaymentReportScalarFieldEnum, PAYMENT_REPORT);
  check("invoice settings", Prisma.InvoiceSettingsScalarFieldEnum, INVOICE_SETTINGS);
  check("invoice links", Prisma.InvoiceLinkScalarFieldEnum, INVOICE_LINK);
  check("invoice counters", Prisma.InvoiceCounterScalarFieldEnum, INVOICE_COUNTER);
  check("company logo", Prisma.CompanyLogoScalarFieldEnum, COMPANY_LOGO);
  check("teams", Prisma.TeamScalarFieldEnum, TEAM);
  check("team members", Prisma.TeamMemberScalarFieldEnum, TEAM_MEMBER);
  check("property units", Prisma.PropertyUnitScalarFieldEnum, PROPERTY_UNIT);
  check("rounds", Prisma.RoundScalarFieldEnum, ROUND);
  check("route moves", Prisma.RouteMoveScalarFieldEnum, ROUTE_MOVE);
  check("round items", Prisma.RoundItemScalarFieldEnum, ROUND_ITEM);
  check("visits", Prisma.VisitScalarFieldEnum, VISIT);
  check("visit rounds", Prisma.VisitRoundScalarFieldEnum, VISIT_ROUND);
  check("visit items", Prisma.VisitItemScalarFieldEnum, VISIT_ITEM);
  check("visit photos", Prisma.VisitPhotoScalarFieldEnum, VISIT_PHOTO);
  check("visit unit notes", Prisma.VisitUnitNoteScalarFieldEnum, VISIT_UNIT_NOTE);
  check("visit sign-offs", Prisma.VisitSignOffScalarFieldEnum, VISIT_SIGN_OFF);
  check("visit corrections", Prisma.VisitCorrectionScalarFieldEnum, VISIT_CORRECTION);
  check("report links", Prisma.ReportLinkScalarFieldEnum, REPORT_LINK);
  check("field sessions", Prisma.FieldSessionScalarFieldEnum, FIELD_SESSION);
  check("storage deletions", Prisma.StorageDeletionScalarFieldEnum, STORAGE_DELETION);
  check("job settings", Prisma.JobSettingsScalarFieldEnum, JOB_SETTINGS);
  check("attendance", Prisma.AttendanceScalarFieldEnum, ATTENDANCE);
  check(
    "attendance corrections",
    Prisma.AttendanceCorrectionScalarFieldEnum,
    ATTENDANCE_CORRECTION,
  );
  check("wages settings", Prisma.WagesSettingsScalarFieldEnum, WAGES_SETTINGS);
  check("worker rates", Prisma.WorkerRateScalarFieldEnum, WORKER_RATE);
  check("pay sheets", Prisma.PaySheetScalarFieldEnum, PAY_SHEET);
  check("pay sheet lines", Prisma.PaySheetLineScalarFieldEnum, PAY_SHEET_LINE);
  check("pay adjustments", Prisma.PayAdjustmentScalarFieldEnum, PAY_ADJUSTMENT);
  check("commission statements", Prisma.CommissionStatementScalarFieldEnum, COMMISSION_STATEMENT);
  check("commission lines", Prisma.CommissionLineScalarFieldEnum, COMMISSION_LINE);
  check("expense categories", Prisma.ExpenseCategoryScalarFieldEnum, EXPENSE_CATEGORY);
  check("expenses", Prisma.ExpenseScalarFieldEnum, EXPENSE);
  check("monthly expenses", Prisma.MonthlyExpenseScalarFieldEnum, MONTHLY_EXPENSE);
});
