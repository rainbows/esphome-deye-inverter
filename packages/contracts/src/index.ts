import { z } from "zod";

export const deviceStatusSchema = z.enum(["online", "offline", "degraded"]);
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;

export const userRoleSchema = z.enum(["owner", "admin", "viewer"]);
export type UserRole = z.infer<typeof userRoleSchema>;

export const authProviderSchema = z.enum(["email", "google"]);
export type AuthProvider = z.infer<typeof authProviderSchema>;

export const commandStatusSchema = z.enum([
  "pending",
  "acked",
  "applied",
  "rejected",
  "timed_out",
  "cancelled",
  "failed"
]);
export type CommandStatus = z.infer<typeof commandStatusSchema>;

export const siteSummarySchema = z.object({
  siteId: z.string(),
  tenantId: z.string(),
  name: z.string(),
  timezone: z.string(),
  status: deviceStatusSchema,
  solarPowerW: z.number(),
  loadPowerW: z.number(),
  gridPowerW: z.number(),
  batteryPowerW: z.number(),
  batterySocPct: z.number(),
  alertsOpen: z.number()
});
export type SiteSummary = z.infer<typeof siteSummarySchema>;

export const tenantSchema = z.object({
  tenantId: z.string(),
  name: z.string(),
  createdAt: z.string()
});
export type Tenant = z.infer<typeof tenantSchema>;

export const adminSiteSchema = z.object({
  siteId: z.string(),
  tenantId: z.string(),
  name: z.string(),
  timezone: z.string(),
  createdAt: z.string()
});
export type AdminSite = z.infer<typeof adminSiteSchema>;

export const membershipSchema = z.object({
  tenantId: z.string(),
  role: userRoleSchema
});
export type Membership = z.infer<typeof membershipSchema>;

export const authUserSchema = z.object({
  userId: z.string(),
  email: z.string().email(),
  displayName: z.string(),
  provider: authProviderSchema,
  createdAt: z.string()
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const authSessionSchema = z.object({
  user: authUserSchema,
  memberships: z.array(membershipSchema),
  tenants: z.array(tenantSchema),
  sites: z.array(adminSiteSchema)
});
export type AuthSession = z.infer<typeof authSessionSchema>;

export const emailRegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(120),
  displayName: z.string().min(2).max(120)
});
export type EmailRegisterInput = z.infer<typeof emailRegisterSchema>;

export const emailLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(120)
});
export type EmailLoginInput = z.infer<typeof emailLoginSchema>;

export const googleLoginSchema = z.object({
  credential: z.string().min(20)
});
export type GoogleLoginInput = z.infer<typeof googleLoginSchema>;

export const createTenantSchema = z.object({
  name: z.string().min(2).max(120)
});
export type CreateTenantInput = z.infer<typeof createTenantSchema>;

export const createSiteSchema = z.object({
  tenantId: z.string(),
  name: z.string().min(2).max(120),
  timezone: z.string().min(2).max(80)
});
export type CreateSiteInput = z.infer<typeof createSiteSchema>;

export const deviceClaimStatusSchema = z.enum(["pending", "claimed", "cancelled", "expired"]);
export type DeviceClaimStatus = z.infer<typeof deviceClaimStatusSchema>;

export const deviceClaimSchema = z.object({
  claimId: z.string(),
  deviceId: z.string(),
  tenantId: z.string(),
  tenantName: z.string(),
  siteId: z.string(),
  siteName: z.string(),
  profileKey: z.string(),
  displayName: z.string(),
  claimCode: z.string(),
  status: deviceClaimStatusSchema,
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  claimedAt: z.string().nullable(),
  cancelledAt: z.string().nullable()
});
export type DeviceClaim = z.infer<typeof deviceClaimSchema>;

export const createDeviceClaimSchema = z.object({
  siteId: z.string(),
  deviceId: z.string().min(3).max(120),
  profileKey: z.string().min(3).max(120),
  displayName: z.string().min(2).max(120),
  expiresInHours: z.number().int().min(1).max(336).default(72)
});
export type CreateDeviceClaimInput = z.infer<typeof createDeviceClaimSchema>;

export const provisionClaimSchema = z.object({
  deviceId: z.string().min(3).max(120),
  claimCode: z.string().min(4).max(40),
  profileKey: z.string().optional(),
  displayName: z.string().optional(),
  currentVersion: z.string().optional()
});
export type ProvisionClaimInput = z.infer<typeof provisionClaimSchema>;

export const provisionClaimResultSchema = z.object({
  deviceId: z.string(),
  tenantId: z.string(),
  siteId: z.string(),
  profileKey: z.string(),
  displayName: z.string(),
  otaChannel: z.string(),
  claimedAt: z.string()
});
export type ProvisionClaimResult = z.infer<typeof provisionClaimResultSchema>;

export const stateMetricSchema = z.object({
  key: z.string(),
  label: z.string(),
  unit: z.string().nullable(),
  kind: z.enum(["number", "boolean", "string"]),
  value: z.union([z.number(), z.boolean(), z.string()]),
  quality: z.enum(["good", "stale", "bad"]),
  updatedAt: z.string()
});
export type StateMetric = z.infer<typeof stateMetricSchema>;

export const commandOptionSchema = z.object({
  value: z.union([z.string(), z.boolean(), z.number()]),
  label: z.string()
});
export type CommandOption = z.infer<typeof commandOptionSchema>;

export const controlDefinitionSchema = z.object({
  key: z.string(),
  label: z.string(),
  description: z.string(),
  input: z.enum(["toggle", "select", "number"]),
  currentValue: z.union([z.string(), z.boolean(), z.number()]),
  options: z.array(commandOptionSchema).optional()
});
export type ControlDefinition = z.infer<typeof controlDefinitionSchema>;

export const deviceStateSchema = z.object({
  deviceId: z.string(),
  siteId: z.string(),
  profileKey: z.string(),
  displayName: z.string(),
  status: deviceStatusSchema,
  updatedAt: z.string(),
  metrics: z.array(stateMetricSchema),
  controls: z.array(controlDefinitionSchema)
});
export type DeviceState = z.infer<typeof deviceStateSchema>;

export const seriesPointSchema = z.object({
  timestamp: z.string(),
  value: z.number()
});
export type SeriesPoint = z.infer<typeof seriesPointSchema>;

export const metricSeriesSchema = z.object({
  deviceId: z.string(),
  metricKey: z.string(),
  label: z.string(),
  category: z.enum(["flow", "battery", "thermal", "pv"]),
  unit: z.string().nullable(),
  points: z.array(seriesPointSchema)
});
export type MetricSeries = z.infer<typeof metricSeriesSchema>;

export const historyWindowSchema = z.enum(["1h", "6h", "24h", "7d"]);
export type HistoryWindow = z.infer<typeof historyWindowSchema>;

export const historyResolutionSchema = z.enum(["5s", "30s", "5m", "1h"]);
export type HistoryResolution = z.infer<typeof historyResolutionSchema>;

export const historyAnchorDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export type HistoryAnchorDate = z.infer<typeof historyAnchorDateSchema>;

export const historyResponseSchema = z.object({
  deviceId: z.string(),
  window: historyWindowSchema,
  anchorDate: historyAnchorDateSchema,
  resolution: historyResolutionSchema,
  series: z.array(metricSeriesSchema)
});
export type HistoryResponse = z.infer<typeof historyResponseSchema>;

export const dashboardDeviceSchema = z.object({
  deviceId: z.string(),
  label: z.string(),
  profileKey: z.string(),
  status: deviceStatusSchema,
  runningStatus: z.string(),
  batterySocPct: z.number(),
  solarPowerW: z.number(),
  loadPowerW: z.number(),
  gridPowerW: z.number(),
  batteryPowerW: z.number(),
  updatedAt: z.string()
});
export type DashboardDevice = z.infer<typeof dashboardDeviceSchema>;

export const dashboardSchema = z.object({
  site: siteSummarySchema,
  devices: z.array(dashboardDeviceSchema),
  highlights: z.array(
    z.object({
      title: z.string(),
      value: z.string(),
      tone: z.enum(["solar", "battery", "grid", "load", "neutral"])
    })
  ),
  charts: z.array(metricSeriesSchema)
});
export type Dashboard = z.infer<typeof dashboardSchema>;

export const createCommandSchema = z.object({
  kind: z.literal("set_control"),
  targetKey: z.string(),
  targetValue: z.union([z.string(), z.boolean(), z.number()]),
  reason: z.string().min(4).max(280)
});
export type CreateCommandInput = z.infer<typeof createCommandSchema>;

export const commandSchema = z.object({
  commandId: z.string(),
  deviceId: z.string(),
  targetKey: z.string(),
  targetValue: z.union([z.string(), z.boolean(), z.number()]),
  reason: z.string(),
  status: commandStatusSchema,
  requestedAt: z.string(),
  completedAt: z.string().nullable()
});
export type Command = z.infer<typeof commandSchema>;

export const commandListSchema = z.object({
  deviceId: z.string(),
  commands: z.array(commandSchema)
});
export type CommandList = z.infer<typeof commandListSchema>;

export const telemetryMetricInputSchema = z.object({
  key: z.string(),
  label: z.string().optional(),
  unit: z.string().nullable().optional(),
  kind: z.enum(["number", "boolean", "string"]).optional(),
  value: z.union([z.number(), z.boolean(), z.string()]),
  quality: z.enum(["good", "stale", "bad"]).default("good"),
  sampledAt: z.string().optional()
});
export type TelemetryMetricInput = z.infer<typeof telemetryMetricInputSchema>;

export const telemetryIngestSchema = z.object({
  messageId: z.string().optional(),
  sentAt: z.string(),
  sampleWindowMs: z.number().int().positive().optional(),
  seq: z.number().int().nonnegative().optional(),
  profileKey: z.string().optional(),
  firmwareVersion: z.string().optional(),
  metrics: z.array(telemetryMetricInputSchema).min(1)
});
export type TelemetryIngestInput = z.infer<typeof telemetryIngestSchema>;

export const telemetryIngestResultSchema = z.object({
  deviceId: z.string(),
  acceptedMetrics: z.number().int().nonnegative(),
  storedSeries: z.number().int().nonnegative(),
  updatedAt: z.string()
});
export type TelemetryIngestResult = z.infer<typeof telemetryIngestResultSchema>;

export const firmwareReleaseStatusSchema = z.enum(["draft", "active", "retired"]);
export type FirmwareReleaseStatus = z.infer<typeof firmwareReleaseStatusSchema>;

export const otaDeploymentStatusSchema = z.enum(["queued", "installing", "succeeded", "failed", "cancelled"]);
export type OtaDeploymentStatus = z.infer<typeof otaDeploymentStatusSchema>;

export const firmwareReleaseSchema = z.object({
  releaseId: z.string(),
  profileKey: z.string(),
  version: z.string(),
  artifactUrl: z.string(),
  checksum: z.string().nullable(),
  notes: z.string(),
  channel: z.string(),
  mandatory: z.boolean(),
  status: firmwareReleaseStatusSchema,
  createdAt: z.string()
});
export type FirmwareRelease = z.infer<typeof firmwareReleaseSchema>;

export const otaDeploymentSchema = z.object({
  deploymentId: z.string(),
  deviceId: z.string(),
  releaseId: z.string(),
  targetVersion: z.string(),
  status: otaDeploymentStatusSchema,
  requestedAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  lastError: z.string().nullable()
});
export type OtaDeployment = z.infer<typeof otaDeploymentSchema>;

export const otaDeviceSummarySchema = z.object({
  deviceId: z.string(),
  currentVersion: z.string(),
  channel: z.string(),
  releases: z.array(firmwareReleaseSchema),
  deployments: z.array(otaDeploymentSchema)
});
export type OtaDeviceSummary = z.infer<typeof otaDeviceSummarySchema>;

export const otaAssignmentSchema = z.object({
  deviceId: z.string(),
  currentVersion: z.string(),
  deployment: otaDeploymentSchema,
  release: firmwareReleaseSchema
});
export type OtaAssignment = z.infer<typeof otaAssignmentSchema>;

export const createFirmwareReleaseSchema = z.object({
  profileKey: z.string(),
  version: z.string(),
  artifactUrl: z.string(),
  checksum: z.string().nullable().optional(),
  notes: z.string().min(4).max(500),
  channel: z.string().min(2).max(32).default("stable"),
  mandatory: z.boolean().default(false)
});
export type CreateFirmwareReleaseInput = z.infer<typeof createFirmwareReleaseSchema>;

export const assignOtaReleaseSchema = z.object({
  releaseId: z.string()
});
export type AssignOtaReleaseInput = z.infer<typeof assignOtaReleaseSchema>;

export const otaStatusReportSchema = z.object({
  deploymentId: z.string(),
  status: otaDeploymentStatusSchema,
  message: z.string().max(500).optional(),
  currentVersion: z.string().optional()
});
export type OtaStatusReportInput = z.infer<typeof otaStatusReportSchema>;
