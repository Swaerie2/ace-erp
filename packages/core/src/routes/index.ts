// Functions without an access check that touch data are deliberately NOT exported here: core code imports
// them directly (readRouteSettings, reserveLookups, getUsage).
export * from "./labels";
export {
  haversineMeters,
  isWalkable,
  needsWalkLookup,
  parseCoordinates,
  walkSecondsEstimate,
  WALK_PREFILTER_FACTOR,
  type Coord,
} from "./geo";
export {
  fakeMapsProvider,
  getMapsProvider,
  googleMapsProvider,
  MAPS_MESSAGES,
  MapsError,
  MAX_MATRIX_SIDE,
  type MapsErrorCode,
  type MapsMode,
  type MapsProvider,
  type MatrixCell,
} from "./maps";
export {
  parseRouteSettingsForm,
  routeSettingsInputSchema,
  type RouteSettingsInput,
} from "./schemas";
export {
  findBase,
  getRouteSettings,
  getRouteUsage,
  ROUTE_SETTINGS_ID,
  saveRouteSettings,
  setBaseByHand,
  type RouteSettingsValues,
} from "./settings";
export { monthKey, type UsageKind } from "./usage";
export {
  addressForLookup,
  displayAddress,
  findLocations,
  listPlaces,
  LOCATIONS_PER_PRESS,
  setManualLocation,
  type FindLocationsResult,
  type PlaceRow,
  type PlacesOverview,
} from "./locations";
export { learnedOnSiteMinutes, onSiteMinutes } from "./on-site";
export { listWalkOverrides, setWalkOverride, walkKey, type WalkOverrideRow } from "./walk";
export {
  getTravelStatus,
  MAX_ELEMENTS_PER_RUN,
  MAX_REQUESTS_PER_RUN,
  refreshTravelTimes,
  UNREACHABLE_METERS,
  UNREACHABLE_SECONDS,
  type RefreshResult,
  type TravelStatus,
} from "./travel";
export * from "./plan";
export * from "./plan-search";
export * from "./plan-text";
export { applyDayOrder, planDay, type ApplyInput, type PlanResult } from "./plan-day";
export type { LeftOut, PlanDay, PlanStopInfo } from "./plan-load";
export {
  applyMove,
  findImprovements,
  listMoves,
  MOVE_AGREE_DAYS,
  needsAttention,
  recordAgreed,
  recordDeclined,
  talkToClient,
  type FindResult,
  type MoveRow,
  type MoveStepResult,
  type TeamLoadNamed,
} from "./moves";
