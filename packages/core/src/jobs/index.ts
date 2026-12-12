// Functions without an access check that touch data are deliberately NOT exported here: core code
// imports them directly.
// requireVisitAccess, recheckVisitAccess and readLiveFieldSession (sibling modules only) are deliberately
// not exported.
export type { AccessibleVisit, JobActor, VisitAccessMode } from "./access";
// processStorageDeletions and applyRetention (no access check) are deliberately not exported.
export { runCleanupNow, runDailyCleanup, type CleanupDeps, type CleanupSummary } from "./cleanup";
export * from "./config";
// jobReportRecipients (no access check) is deliberately not exported.
export {
  JOB_REPORT_MESSAGES,
  deliverJobReport,
  getJobReportState,
  resendJobReport,
  type JobReportDeps,
  type JobReportRender,
  type JobReportFailReason,
  type JobReportOutcome,
  type JobReportState,
  type JobReportStore,
} from "./delivery";
// hashFieldSessionToken is deliberately not exported.
export {
  endFieldSession,
  endFieldSessionByToken,
  listOpenFieldSessions,
  resolveFieldSession,
  startFieldSession,
  type OpenFieldSession,
} from "./field-sessions";
export * from "./jpeg";
export * from "./labels";
export * from "./office";
// mintReportLink (no access check; its token must never leave the caller) and hashReportLinkToken are
// deliberately not exported.
export {
  MAX_ACTIVE_REPORT_LINKS,
  REPORT_LINK_DAYS,
  REPORT_LINK_MESSAGES,
  createReportLink,
  getReportLinkStatus,
  reportWhatsAppContacts,
  revokeReportLinks,
  type ReportLinkStatus,
  type ReportLinkStore,
  type ReportWhatsAppContact,
} from "./links";
export * from "./photo-rules";
// readJobReportRows, readBusinessContact, reportPhotoSizes and readPdfPhotos (no access check) are deliberately
// not exported.
export {
  JOB_REPORT_BUSINESS_NAME,
  PDF_PHOTO_BUDGET,
  buildJobReport,
  formatTimeOnSite,
  loadJobReport,
  selectPdfPhotos,
  type BusinessContact,
  type JobReportDocument,
  type JobReportPhotoGroup,
  type JobReportRows,
  type JobReportSigner,
} from "./report";
// queuePhotoFiles (no access check) is deliberately not exported. readPhotoForReport checks the shared
// secret itself.
export {
  PHOTO_MESSAGES,
  readPhoto,
  readPhotoForReport,
  removePhoto,
  uploadVisitPhoto,
  type PhotoStore,
  type PhotoUpload,
  type UploadOutcome,
} from "./photos";
// syncVisits (no access check) is deliberately not exported.
export {
  createRound,
  endRound,
  getRoundFormOptions,
  listRounds,
  updateRound,
  type RoundFormOptions,
  type RoundListItem,
  type RoundState,
} from "./rounds";
export * from "./schedule";
export * from "./schemas";
// readRetentionMonths (no role check) is deliberately not exported.
export {
  DEFAULT_PHOTO_RETENTION_MONTHS,
  PHOTO_RETENTION_CHOICES,
  getJobSettings,
  updateJobSettings,
  type JobSettingsView,
  type PhotoRetentionMonths,
} from "./settings";
export * from "./signature";
// The staff app's photo storage (server only; Ruling R6). Every function that touches a photo checks access
// itself. memoryPhotoStorage is for tests and is imported directly.
export { PHOTO_SIZES, supabasePhotoStorage, type PhotoSize, type PhotoStorage } from "./storage";
export { JOB_MESSAGES, type JobAuditActor, type JobStore } from "./store";
export {
  archiveMember,
  archiveTeam,
  listLinkableStaff,
  listTeams,
  saveMember,
  saveTeam,
  type TeamListItem,
} from "./teams";
// addUnitLabels (no access check) is deliberately not exported.
export {
  MAX_UNITS_PER_PROPERTY,
  addUnits,
  archiveUnit,
  listUnits,
  setPropertyComplex,
  type AddUnitsResult,
} from "./units";
export {
  WEEK_BOARD_TIMEOUT_MS,
  cancelExtraVisit,
  createExtraVisit,
  getWeekBoard,
  listMissed,
  listOnceOffChoices,
  markMissed,
  moveVisit,
  reorderVisit,
  rescheduleVisit,
  skipVisit,
  unskipVisit,
  type ExtraJobInput,
  type MissedVisit,
  type OnceOffChoice,
  type ReorderDirection,
  type VisitCard,
  type WeekBoard,
} from "./visits";
export * from "./whatsapp";
export {
  DAY_LIST_TIMEOUT_MS,
  JobIncompleteError,
  addCorrection,
  addUnitOnSite,
  arrive,
  completeVisit,
  getDayList,
  getJob,
  markNotDone,
  setItem,
  setUnitNote,
  type DayList,
  type DayListVisit,
  type NextStop,
  type JobView,
} from "./work";
