// `@ace/core/alerts`: the error alert emails. Database-free on purpose (both apps' error hooks load it).
export { maskEmail, type AlertApp } from "./format";
export {
  ALERT_FAILED_LOG,
  ALERT_NOT_SET_UP_LOG,
  ALERT_TIMEOUT_MS,
  alertSetup,
  reportRequestError,
  sendTestAlert,
  type AlertDeps,
  type AlertSender,
} from "./report";
