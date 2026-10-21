/**
 * Application API boundary. The foundation does not fetch operational data.
 * Reuse generated contracts here when an approved feature needs them.
 * The existing client uses same-origin /api paths, owned by the API artifact,
 * independently of this frontend's BASE_URL. Do not prepend the UI base path.
 */
export { healthCheck } from "@workspace/api-client-react";
export type { HealthStatus } from "@workspace/api-client-react";
export { searchTraceability, TraceMatchType } from "@workspace/api-client-react";
export type {
  AccessContext,
  SearchTraceabilityParams,
  TraceSearch,
  TraceMatch,
  TraceBatch,
  TraceRawLot,
  TraceFinishedLot,
  TraceWarning,
  TraceSafety,
} from "@workspace/api-client-react";
export { lookupTraceRoots, getTraceRoot } from "@workspace/api-client-react";
export type { TraceRoots, TraceRootOption, LookupTraceRootsParams, GetTraceRootParams } from "@workspace/api-client-react";
export { listQualityIncidents, listQualityIncidentTargets, createQualityIncident, getListQualityIncidentsQueryKey } from "@workspace/api-client-react";
export type { QualityIncident, QualityIncidentInput, QualityIncidentPage } from "@workspace/api-client-react";
