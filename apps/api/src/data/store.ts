import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

import type {
  AdminSite,
  AssignOtaReleaseInput,
  AuthProvider,
  AuthSession,
  AuthUser,
  Command,
  CreateDeviceClaimInput,
  ControlDefinition,
  DeviceClaim,
  CreateSiteInput,
  CreateFirmwareReleaseInput,
  CreateTenantInput,
  CreateCommandInput,
  Dashboard,
  DeviceState,
  EmailLoginInput,
  EmailRegisterInput,
  FirmwareRelease,
  GoogleLoginInput,
  HistoryAnchorDate,
  HistoryResponse,
  HistoryWindow,
  Membership,
  MetricSeries,
  OtaAssignment,
  OtaDeployment,
  OtaDeviceSummary,
  OtaStatusReportInput,
  ProvisionClaimInput,
  ProvisionClaimResult,
  StateMetric,
  TelemetryIngestInput,
  TelemetryIngestResult
} from "../../../../packages/contracts/src/index";
import { buildDemoSiteSeed, buildHistorySeriesForDevice, HISTORY_RESOLUTION_LABEL } from "./demo-data";
import { createDatabase, type Database, type DatabaseOptions, type QueryResultRow } from "./database";

type ControlValue = string | boolean | number;

const HISTORY_WINDOW_MINUTES: Record<HistoryWindow, number> = {
  "1h": 60,
  "6h": 360,
  "24h": 1440,
  "7d": 10080
};

const RECENT_POINT_RETENTION_HOURS = 48;
const DEMO_ADMIN_EMAIL = "admin@example.com";
const DEMO_ADMIN_PASSWORD = "password123";
const DEMO_ADMIN_NAME = "Solar Admin";

type MetricRow = QueryResultRow & {
  device_id: string;
  metric_key: string;
  label: string;
  unit: string | null;
  kind: StateMetric["kind"];
  value_num: number | null;
  value_bool: boolean | null;
  value_text: string | null;
  quality: StateMetric["quality"];
  updated_at: string;
};

type ControlRow = QueryResultRow & {
  device_id: string;
  control_key: string;
  label: string;
  description: string;
  input_kind: ControlDefinition["input"];
  current_value_type: "number" | "boolean" | "string";
  current_value_num: number | null;
  current_value_bool: boolean | null;
  current_value_text: string | null;
  options_json: string | null;
};

type DeviceRow = QueryResultRow & {
  device_id: string;
  site_id: string;
  profile_key: string;
  display_name: string;
  running_status: string;
  status: DeviceState["status"];
  firmware_version: string;
  ota_channel: string;
  updated_at: string;
};

type SiteRow = QueryResultRow & {
  site_id: string;
  tenant_id: string;
  name: string;
  timezone: string;
  created_at?: string;
};

type TenantRow = QueryResultRow & {
  tenant_id: string;
  name: string;
  created_at: string;
};

type UserRow = QueryResultRow & {
  user_id: string;
  email: string;
  display_name: string;
  provider: AuthProvider;
  created_at: string;
};

type MembershipRow = QueryResultRow & {
  tenant_id: string;
  role: Membership["role"];
};

type DeviceClaimRow = QueryResultRow & {
  claim_id: string;
  device_id: string;
  tenant_id: string;
  tenant_name: string;
  site_id: string;
  site_name: string;
  profile_key: string;
  display_name: string;
  claim_code: string;
  status: DeviceClaim["status"];
  created_at: string;
  expires_at: string | null;
  claimed_at: string | null;
  cancelled_at: string | null;
};

type SeriesMetaRow = QueryResultRow & {
  device_id: string;
  metric_key: string;
  label: string;
  category: MetricSeries["category"];
  unit: string | null;
};

type SeriesPointRow = SeriesMetaRow & {
  point_time: string;
  value: number;
};

type RollupPointRow = SeriesMetaRow & {
  point_time: string;
  avg_value: number;
};

type CommandRow = QueryResultRow & {
  command_id: string;
  device_id: string;
  target_key: string;
  target_value_type: "number" | "boolean" | "string";
  target_value_num: number | null;
  target_value_bool: boolean | null;
  target_value_text: string | null;
  reason: string;
  status: Command["status"];
  requested_at: string;
  completed_at: string | null;
};

type FirmwareReleaseRow = QueryResultRow & {
  release_id: string;
  profile_key: string;
  version: string;
  artifact_url: string;
  checksum: string | null;
  notes: string;
  channel: string;
  mandatory: boolean;
  status: "draft" | "active" | "retired";
  created_at: string;
};

type OtaDeploymentRow = QueryResultRow & {
  deployment_id: string;
  device_id: string;
  release_id: string;
  version: string;
  status: "queued" | "installing" | "succeeded" | "failed" | "cancelled";
  requested_at: string;
  started_at: string | null;
  completed_at: string | null;
  last_error: string | null;
};

function serializeValue(value: ControlValue) {
  if (typeof value === "number") {
    return {
      valueType: "number" as const,
      valueNum: value,
      valueBool: null,
      valueText: null
    };
  }

  if (typeof value === "boolean") {
    return {
      valueType: "boolean" as const,
      valueNum: null,
      valueBool: value,
      valueText: null
    };
  }

  return {
    valueType: "string" as const,
    valueNum: null,
    valueBool: null,
    valueText: value
  };
}

function deserializeValue(row: {
  current_value_type?: string;
  current_value_num?: number | null;
  current_value_bool?: boolean | null;
  current_value_text?: string | null;
  target_value_type?: string;
  target_value_num?: number | null;
  target_value_bool?: boolean | null;
  target_value_text?: string | null;
  kind?: StateMetric["kind"];
  value_num?: number | null;
  value_bool?: boolean | null;
  value_text?: string | null;
}): ControlValue {
  const valueType = row.current_value_type ?? row.target_value_type ?? row.kind;

  switch (valueType) {
    case "number":
      return Number(row.current_value_num ?? row.target_value_num ?? row.value_num ?? 0);
    case "boolean":
      return Boolean(row.current_value_bool ?? row.target_value_bool ?? row.value_bool ?? false);
    default:
      return String(row.current_value_text ?? row.target_value_text ?? row.value_text ?? "");
  }
}

function toMetric(row: MetricRow): StateMetric {
  return {
    key: row.metric_key,
    label: row.label,
    unit: row.unit,
    kind: row.kind,
    value: deserializeValue(row),
    quality: row.quality,
    updatedAt: new Date(row.updated_at).toISOString()
  };
}

function toControl(row: ControlRow): ControlDefinition {
  return {
    key: row.control_key,
    label: row.label,
    description: row.description,
    input: row.input_kind,
    currentValue: deserializeValue(row),
    options: row.options_json ? (JSON.parse(row.options_json) as ControlDefinition["options"]) : undefined
  };
}

function toCommand(row: CommandRow): Command {
  return {
    commandId: row.command_id,
    deviceId: row.device_id,
    targetKey: row.target_key,
    targetValue: deserializeValue(row),
    reason: row.reason,
    status: row.status,
    requestedAt: new Date(row.requested_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null
  };
}

function toFirmwareRelease(row: FirmwareReleaseRow): FirmwareRelease {
  return {
    releaseId: row.release_id,
    profileKey: row.profile_key,
    version: row.version,
    artifactUrl: row.artifact_url,
    checksum: row.checksum,
    notes: row.notes,
    channel: row.channel,
    mandatory: row.mandatory,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString()
  };
}

function toOtaDeployment(row: OtaDeploymentRow): OtaDeployment {
  return {
    deploymentId: row.deployment_id,
    deviceId: row.device_id,
    releaseId: row.release_id,
    targetVersion: row.version,
    status: row.status,
    requestedAt: new Date(row.requested_at).toISOString(),
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    lastError: row.last_error
  };
}

function addHours(timestamp: Date, hours: number) {
  return new Date(timestamp.getTime() + hours * 60 * 60 * 1000).toISOString();
}

function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${randomBytes(4).toString("hex")}`;
}

function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, storedHash: string) {
  const [salt, expectedHash] = storedHash.split(":");
  if (!salt || !expectedHash) {
    return false;
  }

  const actualHash = scryptSync(password, salt, 64).toString("hex");
  return timingSafeEqual(Buffer.from(actualHash, "hex"), Buffer.from(expectedHash, "hex"));
}

function toTenant(row: TenantRow) {
  return {
    tenantId: row.tenant_id,
    name: row.name,
    createdAt: new Date(row.created_at).toISOString()
  };
}

function toAdminSite(row: SiteRow): AdminSite {
  return {
    siteId: row.site_id,
    tenantId: row.tenant_id,
    name: row.name,
    timezone: row.timezone,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString()
  };
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name,
    provider: row.provider,
    createdAt: new Date(row.created_at).toISOString()
  };
}

function toDeviceClaim(row: DeviceClaimRow): DeviceClaim {
  return {
    claimId: row.claim_id,
    deviceId: row.device_id,
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    siteId: row.site_id,
    siteName: row.site_name,
    profileKey: row.profile_key,
    displayName: row.display_name,
    claimCode: row.claim_code,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    claimedAt: row.claimed_at ? new Date(row.claimed_at).toISOString() : null,
    cancelledAt: row.cancelled_at ? new Date(row.cancelled_at).toISOString() : null
  };
}

function createClaimCode() {
  const letters = randomBytes(2).toString("hex").toUpperCase();
  const numbers = randomBytes(2).toString("hex").toUpperCase();
  return `${letters}-${numbers}`;
}

function toMembership(row: MembershipRow): Membership {
  return {
    tenantId: row.tenant_id,
    role: row.role
  };
}

function buildMetricMap(metrics: StateMetric[]) {
  return new Map(metrics.map((metric) => [metric.key, metric]));
}

function metricNumber(metrics: Map<string, StateMetric>, key: string) {
  const metric = metrics.get(key);
  return typeof metric?.value === "number" ? metric.value : 0;
}

function metricString(metrics: Map<string, StateMetric>, key: string) {
  const metric = metrics.get(key);
  return typeof metric?.value === "string" ? metric.value : "";
}

function groupSeries(rows: SeriesPointRow[]) {
  const grouped = new Map<string, MetricSeries>();

  for (const row of rows) {
    const existing = grouped.get(row.metric_key);

    if (existing) {
      existing.points.push({
        timestamp: new Date(row.point_time).toISOString(),
        value: Number(row.value)
      });
      continue;
    }

    grouped.set(row.metric_key, {
      deviceId: row.device_id,
      metricKey: row.metric_key,
      label: row.label,
      category: row.category,
      unit: row.unit,
      points: [
        {
          timestamp: new Date(row.point_time).toISOString(),
          value: Number(row.value)
        }
      ]
    });
  }

  return Array.from(grouped.values());
}

function inferMetricKind(value: ControlValue): StateMetric["kind"] {
  if (typeof value === "number") {
    return "number";
  }

  if (typeof value === "boolean") {
    return "boolean";
  }

  return "string";
}

function inferMetricCategory(metricKey: string): MetricSeries["category"] {
  if (metricKey.startsWith("inverter.") && metricKey.includes("temperature")) {
    return "thermal";
  }

  if (metricKey.startsWith("battery.")) {
    return "battery";
  }

  if (metricKey.startsWith("pv.") && metricKey.includes("voltage")) {
    return "pv";
  }

  return "flow";
}

function formatMetricLabel(metricKey: string) {
  return metricKey
    .split(".")
    .map((segment) => {
      if (/^\d+$/.test(segment)) {
        return segment;
      }

      return segment
        .replace(/_/g, " ")
        .replace(/\b\w/g, (char) => char.toUpperCase());
    })
    .join(" ");
}

function historyRange(anchorDate: HistoryAnchorDate, window: HistoryWindow) {
  const end = new Date(`${anchorDate}T23:55:00.000Z`);
  const start = new Date(end.getTime() - HISTORY_WINDOW_MINUTES[window] * 60_000);

  return { start, end };
}

function toBucketTime(timestamp: string, bucketMinutes: number) {
  const time = new Date(timestamp).getTime();
  const bucketMs = bucketMinutes * 60_000;
  return new Date(Math.floor(time / bucketMs) * bucketMs).toISOString();
}

async function seedDatabase(database: Database) {
  const existingSiteResult = await database.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM sites");
  const seed = buildDemoSiteSeed();

  if (Number(existingSiteResult.rows[0]?.count ?? "0") === 0) {
    await database.pool.query(
      `
        INSERT INTO tenants (tenant_id, name)
        VALUES ($1, $2)
      `,
      [seed.tenantId, "Solar Ops Demo"]
    );

    await database.pool.query(
      `
        INSERT INTO sites (site_id, tenant_id, name, timezone)
        VALUES ($1, $2, $3, $4)
      `,
      [seed.siteId, seed.tenantId, seed.name, seed.timezone]
    );

    for (const device of seed.devices) {
      await database.pool.query(
        `
          INSERT INTO devices (
            device_id,
            site_id,
            profile_key,
            display_name,
            running_status,
            status,
            firmware_version,
            ota_channel,
            updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `,
        [
          device.deviceId,
          device.siteId,
          device.profileKey,
          device.displayName,
          device.runningStatus,
          device.status,
          "0.1.0-dev",
          "stable",
          device.updatedAt
        ]
      );

      for (const metric of device.metrics) {
        const serialized = serializeValue(metric.value);

        await database.pool.query(
          `
            INSERT INTO device_metrics (
              device_id,
              metric_key,
              label,
              unit,
              kind,
              value_num,
              value_bool,
              value_text,
              quality,
              updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
          `,
          [
            device.deviceId,
            metric.key,
            metric.label,
            metric.unit,
            metric.kind,
            serialized.valueNum,
            serialized.valueBool,
            serialized.valueText,
            metric.quality,
            metric.updatedAt
          ]
        );
      }

      for (const control of device.controls) {
        const serialized = serializeValue(control.currentValue);

        await database.pool.query(
          `
            INSERT INTO device_controls (
              device_id,
              control_key,
              label,
              description,
              input_kind,
              current_value_type,
              current_value_num,
              current_value_bool,
              current_value_text,
              options_json
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
          `,
          [
            device.deviceId,
            control.key,
            control.label,
            control.description,
            control.input,
            serialized.valueType,
            serialized.valueNum,
            serialized.valueBool,
            serialized.valueText,
            control.options ? JSON.stringify(control.options) : null
          ]
        );
      }

      for (const series of device.baseSeries) {
        await database.pool.query(
          `
            INSERT INTO metric_series (device_id, metric_key, label, category, unit)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (device_id, metric_key) DO NOTHING
          `,
          [device.deviceId, series.metricKey, series.label, series.category, series.unit]
        );

        for (const point of series.points) {
          await database.pool.query(
            `
              INSERT INTO metric_recent_points (device_id, metric_key, point_time, value)
              VALUES ($1, $2, $3, $4)
              ON CONFLICT (device_id, metric_key, point_time) DO NOTHING
            `,
            [device.deviceId, series.metricKey, point.timestamp, point.value]
          );
        }
      }
    }

    const releaseCreatedAt = "2026-04-11T06:00:00.000Z";
    await database.pool.query(
      `
        INSERT INTO firmware_releases (
          release_id,
          profile_key,
          version,
          artifact_url,
          checksum,
          notes,
          channel,
          mandatory,
          status,
          created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `,
      [
        "rel-esp32-ota-001",
        "deye_hybrid_1p_lv",
        "0.2.0",
        "https://downloads.example.com/firmware/deye-edge-agent-0.2.0.bin",
        "sha256-demo-build-001",
        "Adds local management UI, Wi-Fi onboarding, RS485 debug, and OTA plumbing.",
        "stable",
        false,
        "active",
        releaseCreatedAt
      ]
    );

    await database.pool.query(
      `
        INSERT INTO ota_deployments (
          deployment_id,
          device_id,
          release_id,
          status,
          requested_at,
          started_at,
          completed_at,
          last_error
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `,
      ["dep-ota-001", seed.devices[0].deviceId, "rel-esp32-ota-001", "queued", releaseCreatedAt, null, null, null]
    );
  }

  const demoTenant = await fetchTenant(seed.tenantId, database);
  if (!demoTenant) {
    return;
  }

  const demoUserResult = await database.pool.query<{ user_id: string }>(
    `
      SELECT user_id
      FROM users
      WHERE email = $1
      LIMIT 1
    `,
    [DEMO_ADMIN_EMAIL]
  );

  const demoUserId = demoUserResult.rows[0]?.user_id ?? createId("usr");

  if (!demoUserResult.rows[0]) {
    const createdAt = new Date().toISOString();

    await database.pool.query(
      `
        INSERT INTO users (user_id, email, display_name, created_at)
        VALUES ($1, $2, $3, $4)
      `,
      [demoUserId, DEMO_ADMIN_EMAIL, DEMO_ADMIN_NAME, createdAt]
    );

    await database.pool.query(
      `
        INSERT INTO auth_accounts (account_id, user_id, provider, provider_subject, password_hash, created_at)
        VALUES ($1, $2, 'email', $3, $4, $5)
      `,
      [createId("acct"), demoUserId, DEMO_ADMIN_EMAIL, hashPassword(DEMO_ADMIN_PASSWORD), createdAt]
    );
  }

  await attachUserToTenant(demoUserId, demoTenant.tenant_id, "owner", database);
}

async function fetchSite(siteId: string, database: Database) {
  const result = await database.pool.query<SiteRow>(
    "SELECT site_id, tenant_id, name, timezone, created_at FROM sites WHERE site_id = $1",
    [siteId]
  );

  return result.rows[0] ?? null;
}

async function fetchTenant(tenantId: string, database: Database) {
  const result = await database.pool.query<TenantRow>(
    `
      SELECT tenant_id, name, created_at
      FROM tenants
      WHERE tenant_id = $1
    `,
    [tenantId]
  );

  return result.rows[0] ?? null;
}

async function fetchSessionBundle(userId: string, database: Database): Promise<AuthSession | null> {
  const userResult = await database.pool.query<UserRow>(
    `
      SELECT
        users.user_id,
        users.email,
        users.display_name,
        accounts.provider,
        users.created_at
      FROM users
      LEFT JOIN auth_accounts AS accounts
        ON accounts.user_id = users.user_id
      WHERE users.user_id = $1
      ORDER BY accounts.created_at ASC
      LIMIT 1
    `,
    [userId]
  );

  const user = userResult.rows[0];
  if (!user) {
    return null;
  }

  const membershipResult = await database.pool.query<MembershipRow>(
    `
      SELECT tenant_id, role
      FROM user_memberships
      WHERE user_id = $1
      ORDER BY tenant_id ASC
    `,
    [userId]
  );

  const siteResult = await database.pool.query<SiteRow>(
    `
      SELECT sites.site_id, sites.tenant_id, sites.name, sites.timezone, sites.created_at
      FROM sites
      INNER JOIN user_memberships AS memberships
        ON memberships.tenant_id = sites.tenant_id
      WHERE memberships.user_id = $1
      ORDER BY sites.created_at ASC, sites.name ASC
    `,
    [userId]
  );

  const tenantResult = await database.pool.query<TenantRow>(
    `
      SELECT tenants.tenant_id, tenants.name, tenants.created_at
      FROM tenants
      INNER JOIN user_memberships AS memberships
        ON memberships.tenant_id = tenants.tenant_id
      WHERE memberships.user_id = $1
      ORDER BY tenants.created_at ASC, tenants.name ASC
    `,
    [userId]
  );

  return {
    user: toAuthUser(user),
    memberships: membershipResult.rows.map(toMembership),
    tenants: tenantResult.rows.map(toTenant),
    sites: siteResult.rows.map(toAdminSite)
  };
}

async function attachUserToTenant(userId: string, tenantId: string, role: Membership["role"], database: Database) {
  await database.pool.query(
    `
      INSERT INTO user_memberships (user_id, tenant_id, role)
      VALUES ($1, $2, $3)
      ON CONFLICT (user_id, tenant_id)
      DO UPDATE SET role = EXCLUDED.role
    `,
    [userId, tenantId, role]
  );
}

async function fetchDevicesForSite(siteId: string, database: Database) {
  const result = await database.pool.query<DeviceRow>(
    `
      SELECT device_id, site_id, profile_key, display_name, running_status, status, updated_at
      , firmware_version, ota_channel
      FROM devices
      WHERE site_id = $1
      ORDER BY device_id ASC
    `,
    [siteId]
  );

  return result.rows;
}

async function fetchDevice(deviceId: string, database: Database) {
  const result = await database.pool.query<DeviceRow>(
    `
      SELECT device_id, site_id, profile_key, display_name, running_status, status, updated_at
      , firmware_version, ota_channel
      FROM devices
      WHERE device_id = $1
    `,
    [deviceId]
  );

  return result.rows[0] ?? null;
}

async function requireSiteAdminAccess(userId: string, siteId: string, database: Database) {
  const result = await database.pool.query<SiteRow & MembershipRow>(
    `
      SELECT sites.site_id, sites.tenant_id, sites.name, sites.timezone, sites.created_at, memberships.role
      FROM sites
      INNER JOIN user_memberships AS memberships
        ON memberships.tenant_id = sites.tenant_id
      WHERE memberships.user_id = $1
        AND sites.site_id = $2
      LIMIT 1
    `,
    [userId, siteId]
  );

  const site = result.rows[0];
  if (!site || (site.role !== "owner" && site.role !== "admin")) {
    throw new Error("You do not have permission to manage devices in this site");
  }

  return site;
}

async function syncExpiredClaims(database: Database) {
  await database.pool.query(
    `
      UPDATE device_claims
      SET status = 'expired'
      WHERE status = 'pending'
        AND expires_at IS NOT NULL
        AND expires_at <= now()
    `
  );
}

async function fetchDeviceClaimsBySite(siteId: string, database: Database) {
  await syncExpiredClaims(database);
  const result = await database.pool.query<DeviceClaimRow>(
    `
      SELECT
        claims.claim_id,
        claims.device_id,
        claims.tenant_id,
        tenants.name AS tenant_name,
        claims.site_id,
        sites.name AS site_name,
        claims.profile_key,
        claims.display_name,
        claims.claim_code,
        claims.status,
        claims.created_at,
        claims.expires_at,
        claims.claimed_at,
        claims.cancelled_at
      FROM device_claims AS claims
      INNER JOIN tenants
        ON tenants.tenant_id = claims.tenant_id
      INNER JOIN sites
        ON sites.site_id = claims.site_id
      WHERE claims.site_id = $1
      ORDER BY claims.created_at DESC
    `,
    [siteId]
  );

  return result.rows.map(toDeviceClaim);
}

async function fetchDeviceClaimByCode(deviceId: string, claimCode: string, database: Database) {
  await syncExpiredClaims(database);
  const result = await database.pool.query<DeviceClaimRow>(
    `
      SELECT
        claims.claim_id,
        claims.device_id,
        claims.tenant_id,
        tenants.name AS tenant_name,
        claims.site_id,
        sites.name AS site_name,
        claims.profile_key,
        claims.display_name,
        claims.claim_code,
        claims.status,
        claims.created_at,
        claims.expires_at,
        claims.claimed_at,
        claims.cancelled_at
      FROM device_claims AS claims
      INNER JOIN tenants
        ON tenants.tenant_id = claims.tenant_id
      INNER JOIN sites
        ON sites.site_id = claims.site_id
      WHERE claims.device_id = $1
        AND claims.claim_code = $2
      LIMIT 1
    `,
    [deviceId, claimCode]
  );

  return result.rows[0] ? toDeviceClaim(result.rows[0]) : null;
}

async function fetchDeviceClaimById(claimId: string, database: Database) {
  await syncExpiredClaims(database);
  const result = await database.pool.query<DeviceClaimRow>(
    `
      SELECT
        claims.claim_id,
        claims.device_id,
        claims.tenant_id,
        tenants.name AS tenant_name,
        claims.site_id,
        sites.name AS site_name,
        claims.profile_key,
        claims.display_name,
        claims.claim_code,
        claims.status,
        claims.created_at,
        claims.expires_at,
        claims.claimed_at,
        claims.cancelled_at
      FROM device_claims AS claims
      INNER JOIN tenants
        ON tenants.tenant_id = claims.tenant_id
      INNER JOIN sites
        ON sites.site_id = claims.site_id
      WHERE claims.claim_id = $1
      LIMIT 1
    `,
    [claimId]
  );

  return result.rows[0] ? toDeviceClaim(result.rows[0]) : null;
}

async function fetchMetrics(deviceId: string, database: Database) {
  const result = await database.pool.query<MetricRow>(
    `
      SELECT
        device_id,
        metric_key,
        label,
        unit,
        kind,
        value_num,
        value_bool,
        value_text,
        quality,
        updated_at
      FROM device_metrics
      WHERE device_id = $1
      ORDER BY metric_key ASC
    `,
    [deviceId]
  );

  return result.rows.map(toMetric);
}

async function fetchControls(deviceId: string, database: Database) {
  const result = await database.pool.query<ControlRow>(
    `
      SELECT
        device_id,
        control_key,
        label,
        description,
        input_kind,
        current_value_type,
        current_value_num,
        current_value_bool,
        current_value_text,
        options_json
      FROM device_controls
      WHERE device_id = $1
      ORDER BY control_key ASC
    `,
    [deviceId]
  );

  return result.rows.map(toControl);
}

async function fetchFirmwareReleases(database: Database, profileKey?: string | null, channel?: string | null) {
  const params: unknown[] = [];
  const clauses: string[] = [];

  if (profileKey) {
    params.push(profileKey);
    clauses.push(`profile_key = $${params.length}`);
  }

  if (channel) {
    params.push(channel);
    clauses.push(`channel = $${params.length}`);
  }

  const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const result = await database.pool.query<FirmwareReleaseRow>(
    `
      SELECT
        release_id,
        profile_key,
        version,
        artifact_url,
        checksum,
        notes,
        channel,
        mandatory,
        status,
        created_at
      FROM firmware_releases
      ${whereClause}
      ORDER BY created_at DESC
    `,
    params
  );

  return result.rows.map(toFirmwareRelease);
}

async function fetchDeviceOtaDeployments(deviceId: string, database: Database) {
  const result = await database.pool.query<OtaDeploymentRow>(
    `
      SELECT
        deployments.deployment_id,
        deployments.device_id,
        deployments.release_id,
        releases.version,
        deployments.status,
        deployments.requested_at,
        deployments.started_at,
        deployments.completed_at,
        deployments.last_error
      FROM ota_deployments AS deployments
      INNER JOIN firmware_releases AS releases
        ON releases.release_id = deployments.release_id
      WHERE deployments.device_id = $1
      ORDER BY deployments.requested_at DESC
    `,
    [deviceId]
  );

  return result.rows.map(toOtaDeployment);
}

async function fetchLatestOtaAssignment(deviceId: string, database: Database) {
  const result = await database.pool.query<OtaDeploymentRow &
    FirmwareReleaseRow & {
      release_status: FirmwareRelease["status"];
    }>(
    `
      SELECT
        deployments.deployment_id,
        deployments.device_id,
        deployments.release_id,
        releases.version,
        deployments.status,
        deployments.requested_at,
        deployments.started_at,
        deployments.completed_at,
        deployments.last_error,
        releases.profile_key,
        releases.artifact_url,
        releases.checksum,
        releases.notes,
        releases.channel,
        releases.mandatory,
        releases.status AS release_status,
        releases.created_at
      FROM ota_deployments AS deployments
      INNER JOIN firmware_releases AS releases
        ON releases.release_id = deployments.release_id
      WHERE deployments.device_id = $1
        AND deployments.status IN ('queued', 'installing')
      ORDER BY deployments.requested_at DESC
      LIMIT 1
    `,
    [deviceId]
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  const deployment = toOtaDeployment(row);
  const release = toFirmwareRelease({
    release_id: row.release_id,
    profile_key: row.profile_key,
    version: row.version,
    artifact_url: row.artifact_url,
    checksum: row.checksum,
    notes: row.notes,
    channel: row.channel,
    mandatory: row.mandatory,
    status: row.release_status ?? "active",
    created_at: row.created_at
  } as FirmwareReleaseRow);

  return { deployment, release };
}

async function fetchRecentSeries(deviceId: string, database: Database, metricKey?: string | null) {
  const params: unknown[] = [deviceId];
  const metricKeyClause = metricKey ? "AND series.metric_key = $2" : "";

  if (metricKey) {
    params.push(metricKey);
  }

  const result = await database.pool.query<SeriesPointRow>(
    `
      SELECT
        series.device_id,
        series.metric_key,
        series.label,
        series.category,
        series.unit,
        points.point_time,
        points.value
      FROM metric_series AS series
      INNER JOIN metric_recent_points AS points
        ON points.device_id = series.device_id
       AND points.metric_key = series.metric_key
      WHERE series.device_id = $1
      ${metricKeyClause}
      ORDER BY series.metric_key ASC, points.point_time ASC
    `,
    params
  );

  return groupSeries(result.rows);
}

async function fetchAllSeriesKeys(deviceId: string, database: Database) {
  const result = await database.pool.query<SeriesMetaRow>(
    `
      SELECT device_id, metric_key, label, category, unit
      FROM metric_series
      WHERE device_id = $1
      ORDER BY metric_key ASC
    `,
    [deviceId]
  );

  return result.rows;
}

async function ensureHistoricalSeries(
  deviceId: string,
  keys: string[] | null,
  window: HistoryWindow,
  anchorDate: HistoryAnchorDate,
  database: Database
) {
  const metadata = await fetchAllSeriesKeys(deviceId, database);

  if (metadata.length === 0) {
    return false;
  }

  const targetKeys = keys?.length ? metadata.filter((row) => keys.includes(row.metric_key)).map((row) => row.metric_key) : metadata.map((row) => row.metric_key);

  if (targetKeys.length === 0) {
    return true;
  }

  const existingResult = await database.pool.query<{ metric_key: string }>(
    `
      SELECT DISTINCT metric_key
      FROM metric_history_points
      WHERE device_id = $1 AND window_key = $2 AND anchor_date = $3
    `,
    [deviceId, window, anchorDate]
  );

  const existingKeys = new Set(existingResult.rows.map((row) => row.metric_key));
  const missingKeys = targetKeys.filter((key) => !existingKeys.has(key));

  if (missingKeys.length === 0) {
    return true;
  }

  const generatedSeries = buildHistorySeriesForDevice(deviceId, window, anchorDate, missingKeys);

  if (!generatedSeries) {
    return false;
  }

  for (const series of generatedSeries) {
    for (const point of series.points) {
      await database.pool.query(
        `
          INSERT INTO metric_history_points (
            device_id,
            metric_key,
            window_key,
            anchor_date,
            point_time,
            value
          ) VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (device_id, metric_key, window_key, anchor_date, point_time) DO NOTHING
        `,
        [deviceId, series.metricKey, window, anchorDate, point.timestamp, point.value]
      );
    }
  }

  return true;
}

async function fetchHistoricalSeries(
  deviceId: string,
  keys: string[] | null,
  window: HistoryWindow,
  anchorDate: HistoryAnchorDate,
  database: Database
): Promise<MetricSeries[]> {
  const params: unknown[] = [deviceId, window, anchorDate];
  const filterClause =
    keys && keys.length > 0
      ? `AND series.metric_key IN (${keys.map((_, index) => `$${index + 4}`).join(", ")})`
      : "";

  if (keys?.length) {
    params.push(...keys);
  }

  const result = await database.pool.query<SeriesPointRow>(
    `
      SELECT
        series.device_id,
        series.metric_key,
        series.label,
        series.category,
        series.unit,
        history.point_time,
        history.value
      FROM metric_series AS series
      INNER JOIN metric_history_points AS history
        ON history.device_id = series.device_id
       AND history.metric_key = series.metric_key
      WHERE history.device_id = $1
        AND history.window_key = $2
        AND history.anchor_date = $3
        ${filterClause}
      ORDER BY series.metric_key ASC, history.point_time ASC
    `,
    params
  );

  const grouped = groupSeries(result.rows);

  if (!keys?.length) {
    return grouped;
  }

  const order = new Map(keys.map((key, index) => [key, index]));
  return grouped.sort((left, right) => (order.get(left.metricKey) ?? Number.MAX_SAFE_INTEGER) - (order.get(right.metricKey) ?? Number.MAX_SAFE_INTEGER));
}

async function fetchRawHistoricalSeries(
  deviceId: string,
  keys: string[] | null,
  window: HistoryWindow,
  anchorDate: HistoryAnchorDate,
  database: Database
) {
  const { start, end } = historyRange(anchorDate, window);
  const params: unknown[] = [deviceId, start.toISOString(), end.toISOString()];
  const filterClause =
    keys && keys.length > 0
      ? `AND series.metric_key IN (${keys.map((_, index) => `$${index + 4}`).join(", ")})`
      : "";

  if (keys?.length) {
    params.push(...keys);
  }

  const result = await database.pool.query<SeriesPointRow>(
    `
      SELECT
        series.device_id,
        series.metric_key,
        series.label,
        series.category,
        series.unit,
        samples.sample_time AS point_time,
        samples.value_num AS value
      FROM metric_series AS series
      INNER JOIN telemetry_samples AS samples
        ON samples.device_id = series.device_id
       AND samples.metric_key = series.metric_key
      WHERE samples.device_id = $1
        AND samples.sample_time >= $2
        AND samples.sample_time <= $3
        AND samples.value_num IS NOT NULL
        ${filterClause}
      ORDER BY series.metric_key ASC, samples.sample_time ASC
    `,
    params
  );

  const grouped = groupSeries(result.rows);

  if (!keys?.length) {
    return grouped;
  }

  const order = new Map(keys.map((key, index) => [key, index]));
  return grouped.sort((left, right) => (order.get(left.metricKey) ?? Number.MAX_SAFE_INTEGER) - (order.get(right.metricKey) ?? Number.MAX_SAFE_INTEGER));
}

async function upsertNumericRollup(
  database: Database,
  tableName: "telemetry_rollup_1m" | "telemetry_rollup_15m",
  deviceId: string,
  metricKey: string,
  bucketTime: string,
  value: number,
  updatedAt: string
) {
  await database.pool.query(
    `
      INSERT INTO ${tableName} (
        device_id,
        metric_key,
        bucket_time,
        min_num,
        max_num,
        sum_num,
        last_num,
        sample_count,
        updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (device_id, metric_key, bucket_time)
      DO UPDATE SET
        min_num = CASE
          WHEN ${tableName}.min_num < EXCLUDED.min_num THEN ${tableName}.min_num
          ELSE EXCLUDED.min_num
        END,
        max_num = CASE
          WHEN ${tableName}.max_num > EXCLUDED.max_num THEN ${tableName}.max_num
          ELSE EXCLUDED.max_num
        END,
        sum_num = ${tableName}.sum_num + EXCLUDED.sum_num,
        last_num = EXCLUDED.last_num,
        sample_count = ${tableName}.sample_count + EXCLUDED.sample_count,
        updated_at = EXCLUDED.updated_at
    `,
    [deviceId, metricKey, bucketTime, value, value, value, value, 1, updatedAt]
  );
}

function groupRollupSeries(rows: RollupPointRow[], keys: string[] | null) {
  const grouped = new Map<string, MetricSeries>();

  for (const row of rows) {
    const existing = grouped.get(row.metric_key);

    if (existing) {
      existing.points.push({
        timestamp: new Date(row.point_time).toISOString(),
        value: Number(row.avg_value)
      });
      continue;
    }

    grouped.set(row.metric_key, {
      deviceId: row.device_id,
      metricKey: row.metric_key,
      label: row.label,
      category: row.category,
      unit: row.unit,
      points: [
        {
          timestamp: new Date(row.point_time).toISOString(),
          value: Number(row.avg_value)
        }
      ]
    });
  }

  const result = Array.from(grouped.values());

  if (!keys?.length) {
    return result;
  }

  const order = new Map(keys.map((key, index) => [key, index]));
  return result.sort((left, right) => (order.get(left.metricKey) ?? Number.MAX_SAFE_INTEGER) - (order.get(right.metricKey) ?? Number.MAX_SAFE_INTEGER));
}

async function fetchRollupHistoricalSeries(
  deviceId: string,
  keys: string[] | null,
  window: HistoryWindow,
  anchorDate: HistoryAnchorDate,
  database: Database
) {
  if (window !== "24h" && window !== "7d") {
    return [];
  }

  const { start, end } = historyRange(anchorDate, window);
  const isDailyWindow = window === "24h";
  const tableName = isDailyWindow ? "telemetry_rollup_1m" : "telemetry_rollup_15m";
  const params: unknown[] = [deviceId, start.toISOString(), end.toISOString()];
  const filterClause =
    keys && keys.length > 0
      ? `AND series.metric_key IN (${keys.map((_, index) => `$${index + 4}`).join(", ")})`
      : "";

  if (keys?.length) {
    params.push(...keys);
  }

  const result = await database.pool.query<QueryResultRow & SeriesMetaRow & { bucket_time: string; sum_num: number; sample_count: number }>(
    `
      SELECT
        series.device_id,
        series.metric_key,
        series.label,
        series.category,
        series.unit,
        rollup.bucket_time,
        rollup.sum_num,
        rollup.sample_count
      FROM metric_series AS series
      INNER JOIN ${tableName} AS rollup
        ON rollup.device_id = series.device_id
       AND rollup.metric_key = series.metric_key
      WHERE rollup.device_id = $1
        AND rollup.bucket_time >= $2
        AND rollup.bucket_time <= $3
        ${filterClause}
      ORDER BY series.metric_key ASC, rollup.bucket_time ASC
    `,
    params
  );

  const bucketMinutes = isDailyWindow ? 5 : 60;
  const aggregated = new Map<
    string,
    {
      device_id: string;
      metric_key: string;
      label: string;
      category: MetricSeries["category"];
      unit: string | null;
      point_time: string;
      sum: number;
      samples: number;
    }
  >();

  for (const row of result.rows) {
    const pointTime = toBucketTime(row.bucket_time, bucketMinutes);
    const aggregateKey = `${row.metric_key}:${pointTime}`;
    const existing = aggregated.get(aggregateKey);

    if (existing) {
      existing.sum += Number(row.sum_num);
      existing.samples += Number(row.sample_count);
      continue;
    }

    aggregated.set(aggregateKey, {
      device_id: row.device_id,
      metric_key: row.metric_key,
      label: row.label,
      category: row.category,
      unit: row.unit,
      point_time: pointTime,
      sum: Number(row.sum_num),
      samples: Number(row.sample_count)
    });
  }

  const normalizedRows: RollupPointRow[] = Array.from(aggregated.values())
    .map((row) => ({
      device_id: row.device_id,
      metric_key: row.metric_key,
      label: row.label,
      category: row.category,
      unit: row.unit,
      point_time: row.point_time,
      avg_value: row.samples > 0 ? row.sum / row.samples : 0
    }))
    .sort((left, right) => {
      if (left.metric_key === right.metric_key) {
        return new Date(left.point_time).getTime() - new Date(right.point_time).getTime();
      }

      return left.metric_key.localeCompare(right.metric_key);
    });

  return groupRollupSeries(normalizedRows, keys);
}

export type AppStore = Awaited<ReturnType<typeof createAppStore>>;

export async function createAppStore(options: DatabaseOptions = {}) {
  const database = await createDatabase(options);
  await seedDatabase(database);

  return {
    async close() {
      await database.close();
    },

    async registerWithEmail(input: EmailRegisterInput): Promise<AuthSession> {
      const existingUserResult = await database.pool.query<UserRow>(
        `
          SELECT user_id, email, display_name, 'email' AS provider, created_at
          FROM users
          WHERE email = $1
        `,
        [input.email.toLowerCase()]
      );

      if (existingUserResult.rows[0]) {
        throw new Error("An account with this email already exists");
      }

      const userId = createId("usr");
      const accountId = createId("acct");
      const createdAt = new Date().toISOString();

      await database.pool.query(
        `
          INSERT INTO users (user_id, email, display_name, created_at)
          VALUES ($1, $2, $3, $4)
        `,
        [userId, input.email.toLowerCase(), input.displayName, createdAt]
      );

      await database.pool.query(
        `
          INSERT INTO auth_accounts (account_id, user_id, provider, provider_subject, password_hash, created_at)
          VALUES ($1, $2, 'email', $3, $4, $5)
        `,
        [accountId, userId, input.email.toLowerCase(), hashPassword(input.password), createdAt]
      );

      const membershipCount = await database.pool.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM user_memberships"
      );

      if (Number(membershipCount.rows[0]?.count ?? "0") === 0) {
        const demoTenant = await fetchTenant("tenant-solar-ops", database);
        if (demoTenant) {
          await attachUserToTenant(userId, demoTenant.tenant_id, "owner", database);
        }
      }

      const session = await fetchSessionBundle(userId, database);
      if (!session) {
        throw new Error("Failed to build session");
      }

      return session;
    },

    async loginWithEmail(input: EmailLoginInput): Promise<AuthSession> {
      const result = await database.pool.query<
        UserRow & {
          password_hash: string | null;
        }
      >(
        `
          SELECT
            users.user_id,
            users.email,
            users.display_name,
            'email' AS provider,
            users.created_at,
            accounts.password_hash
          FROM users
          INNER JOIN auth_accounts AS accounts
            ON accounts.user_id = users.user_id
          WHERE users.email = $1
            AND accounts.provider = 'email'
          LIMIT 1
        `,
        [input.email.toLowerCase()]
      );

      const row = result.rows[0];
      if (!row?.password_hash || !verifyPassword(input.password, row.password_hash)) {
        throw new Error("Invalid email or password");
      }

      const session = await fetchSessionBundle(row.user_id, database);
      if (!session) {
        throw new Error("Failed to build session");
      }

      return session;
    },

    async loginWithGoogleProfile(profile: { email: string; displayName: string; subject: string }): Promise<AuthSession> {
      const existingAccountResult = await database.pool.query<{ user_id: string }>(
        `
          SELECT user_id
          FROM auth_accounts
          WHERE provider = 'google' AND provider_subject = $1
          LIMIT 1
        `,
        [profile.subject]
      );

      let userId = existingAccountResult.rows[0]?.user_id;

      if (!userId) {
        const existingUserResult = await database.pool.query<{ user_id: string }>(
          `
            SELECT user_id
            FROM users
            WHERE email = $1
            LIMIT 1
          `,
          [profile.email.toLowerCase()]
        );

        userId = existingUserResult.rows[0]?.user_id ?? createId("usr");

        if (!existingUserResult.rows[0]) {
          await database.pool.query(
            `
              INSERT INTO users (user_id, email, display_name, created_at)
              VALUES ($1, $2, $3, $4)
            `,
            [userId, profile.email.toLowerCase(), profile.displayName, new Date().toISOString()]
          );
        } else {
          await database.pool.query(
            `
              UPDATE users
              SET display_name = $2
              WHERE user_id = $1
            `,
            [userId, profile.displayName]
          );
        }

        await database.pool.query(
          `
            INSERT INTO auth_accounts (account_id, user_id, provider, provider_subject, password_hash, created_at)
            VALUES ($1, $2, 'google', $3, NULL, $4)
            ON CONFLICT (provider, provider_subject) DO NOTHING
          `,
          [createId("acct"), userId, profile.subject, new Date().toISOString()]
        );
      }

      const session = await fetchSessionBundle(userId, database);
      if (!session) {
        throw new Error("Failed to build session");
      }

      return session;
    },

    async createSession(userId: string) {
      const sessionId = randomBytes(24).toString("hex");
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();

      await database.pool.query(
        `
          INSERT INTO auth_sessions (session_id, user_id, expires_at)
          VALUES ($1, $2, $3)
        `,
        [sessionId, userId, expiresAt]
      );

      return { sessionId, expiresAt };
    },

    async getSession(sessionId: string): Promise<AuthSession | null> {
      const result = await database.pool.query<{ user_id: string }>(
        `
          SELECT user_id
          FROM auth_sessions
          WHERE session_id = $1 AND expires_at > now()
          LIMIT 1
        `,
        [sessionId]
      );

      const userId = result.rows[0]?.user_id;
      if (!userId) {
        return null;
      }

      return fetchSessionBundle(userId, database);
    },

    async deleteSession(sessionId: string) {
      await database.pool.query("DELETE FROM auth_sessions WHERE session_id = $1", [sessionId]);
    },

    async createTenant(userId: string, input: CreateTenantInput) {
      const tenantId = `tenant-${input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "solar"}-${randomBytes(2).toString("hex")}`;
      const createdAt = new Date().toISOString();

      await database.pool.query(
        `
          INSERT INTO tenants (tenant_id, name, created_at)
          VALUES ($1, $2, $3)
        `,
        [tenantId, input.name, createdAt]
      );

      await attachUserToTenant(userId, tenantId, "owner", database);
      const tenant = await fetchTenant(tenantId, database);
      return tenant ? toTenant(tenant) : null;
    },

    async createSite(userId: string, input: CreateSiteInput) {
      const membershipResult = await database.pool.query<MembershipRow>(
        `
          SELECT tenant_id, role
          FROM user_memberships
          WHERE user_id = $1 AND tenant_id = $2
          LIMIT 1
        `,
        [userId, input.tenantId]
      );

      const membership = membershipResult.rows[0];
      if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
        throw new Error("You do not have permission to create sites in this tenant");
      }

      const siteId = `site-${input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "solar"}-${randomBytes(2).toString("hex")}`;
      const createdAt = new Date().toISOString();

      await database.pool.query(
        `
          INSERT INTO sites (site_id, tenant_id, name, timezone, created_at)
          VALUES ($1, $2, $3, $4, $5)
        `,
        [siteId, input.tenantId, input.name, input.timezone, createdAt]
      );

      const site = await fetchSite(siteId, database);
      return site ? toAdminSite(site) : null;
    },

    async listDeviceClaims(userId: string, siteId: string) {
      await requireSiteAdminAccess(userId, siteId, database);
      return fetchDeviceClaimsBySite(siteId, database);
    },

    async createDeviceClaim(userId: string, input: CreateDeviceClaimInput) {
      const site = await requireSiteAdminAccess(userId, input.siteId, database);
      const tenant = await fetchTenant(site.tenant_id, database);
      if (!tenant) {
        throw new Error("Tenant not found for site");
      }

      const existingDevice = await fetchDevice(input.deviceId, database);
      const claimId = createId("claim");
      const claimCode = createClaimCode();
      const createdAtDate = new Date();
      const createdAt = createdAtDate.toISOString();
      const expiresAt = addHours(createdAtDate, input.expiresInHours ?? 72);

      await database.pool.query(
        `
          INSERT INTO device_claims (
            claim_id,
            device_id,
            tenant_id,
            site_id,
            profile_key,
            display_name,
            claim_code,
            status,
            created_by_user_id,
            created_at,
            expires_at,
            cancelled_at,
            claimed_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8, $9, $10, NULL, NULL)
          ON CONFLICT (device_id)
          DO UPDATE SET
            tenant_id = EXCLUDED.tenant_id,
            site_id = EXCLUDED.site_id,
            profile_key = EXCLUDED.profile_key,
            display_name = EXCLUDED.display_name,
            claim_code = EXCLUDED.claim_code,
            status = 'pending',
            created_by_user_id = EXCLUDED.created_by_user_id,
            created_at = EXCLUDED.created_at,
            expires_at = EXCLUDED.expires_at,
            cancelled_at = NULL,
            claimed_at = NULL
        `,
        [claimId, input.deviceId, site.tenant_id, site.site_id, input.profileKey, input.displayName, claimCode, userId, createdAt, expiresAt]
      );

      if (existingDevice) {
        await database.pool.query(
          `
            UPDATE devices
            SET
              site_id = $2,
              profile_key = $3,
              display_name = $4,
              updated_at = $5
            WHERE device_id = $1
          `,
          [input.deviceId, site.site_id, input.profileKey, input.displayName, createdAt]
        );
      }

      const createdClaim = await fetchDeviceClaimsBySite(site.site_id, database);
      const match = createdClaim.find((claim) => claim.deviceId === input.deviceId && claim.claimCode === claimCode);

      return (
        match ?? {
          claimId,
          deviceId: input.deviceId,
          tenantId: site.tenant_id,
          tenantName: tenant.name,
          siteId: site.site_id,
          siteName: site.name,
          profileKey: input.profileKey,
          displayName: input.displayName,
          claimCode,
          status: "pending",
          createdAt,
          expiresAt,
          claimedAt: null,
          cancelledAt: null
        }
      );
    },

    async cancelDeviceClaim(userId: string, claimId: string) {
      const claim = await fetchDeviceClaimById(claimId, database);
      if (!claim) {
        throw new Error("Device claim not found");
      }

      await requireSiteAdminAccess(userId, claim.siteId, database);
      if (claim.status === "claimed") {
        throw new Error("Claimed devices cannot be cancelled");
      }

      const cancelledAt = new Date().toISOString();
      await database.pool.query(
        `
          UPDATE device_claims
          SET
            status = 'cancelled',
            cancelled_at = $2
          WHERE claim_id = $1
        `,
        [claimId, cancelledAt]
      );

      const cancelledClaim = await fetchDeviceClaimById(claimId, database);
      if (!cancelledClaim) {
        throw new Error("Device claim not found after cancellation");
      }

      return cancelledClaim;
    },

    async provisionClaim(input: ProvisionClaimInput): Promise<ProvisionClaimResult | null> {
      const claim = await fetchDeviceClaimByCode(input.deviceId, input.claimCode.trim().toUpperCase(), database);
      if (!claim) {
        return null;
      }

      if (claim.status === "expired") {
        throw new Error("Claim code has expired");
      }

      if (claim.status === "cancelled") {
        throw new Error("Claim code has been cancelled");
      }

      if (claim.status !== "pending") {
        return null;
      }

      const claimedAt = new Date().toISOString();
      const existingDevice = await fetchDevice(input.deviceId, database);
      const nextDisplayName = input.displayName?.trim() || claim.displayName;
      const nextProfileKey = input.profileKey?.trim() || claim.profileKey;
      const nextFirmwareVersion = input.currentVersion?.trim() || existingDevice?.firmware_version || "0.1.0-dev";
      const nextOtaChannel = existingDevice?.ota_channel || "stable";

      if (existingDevice) {
        await database.pool.query(
          `
            UPDATE devices
            SET
              site_id = $2,
              profile_key = $3,
              display_name = $4,
              status = 'offline',
              firmware_version = $5,
              updated_at = $6
            WHERE device_id = $1
          `,
          [input.deviceId, claim.siteId, nextProfileKey, nextDisplayName, nextFirmwareVersion, claimedAt]
        );
      } else {
        await database.pool.query(
          `
            INSERT INTO devices (
              device_id,
              site_id,
              profile_key,
              display_name,
              running_status,
              status,
              firmware_version,
              ota_channel,
              updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          `,
          [input.deviceId, claim.siteId, nextProfileKey, nextDisplayName, "commissioning", "offline", nextFirmwareVersion, nextOtaChannel, claimedAt]
        );
      }

      await database.pool.query(
        `
          UPDATE device_claims
          SET
            status = 'claimed',
            claimed_at = $2,
            display_name = $3,
            profile_key = $4
          WHERE device_id = $1
        `,
        [input.deviceId, claimedAt, nextDisplayName, nextProfileKey]
      );

      return {
        deviceId: input.deviceId,
        tenantId: claim.tenantId,
        siteId: claim.siteId,
        profileKey: nextProfileKey,
        displayName: nextDisplayName,
        otaChannel: nextOtaChannel,
        claimedAt
      };
    },

    async listSiteDashboard(siteId: string): Promise<Dashboard | null> {
      const site = await fetchSite(siteId, database);

      if (!site) {
        return null;
      }

      const devices = await fetchDevicesForSite(siteId, database);
      const deviceSummaries = await Promise.all(
        devices.map(async (device) => {
          const metrics = buildMetricMap(await fetchMetrics(device.device_id, database));

          return {
            deviceId: device.device_id,
            label: device.display_name,
            profileKey: device.profile_key,
            status: device.status,
            runningStatus: metricString(metrics, "device.running_status") || device.running_status,
            batterySocPct: metricNumber(metrics, "battery.soc_pct"),
            solarPowerW: metricNumber(metrics, "pv.1.power_w") + metricNumber(metrics, "pv.2.power_w"),
            loadPowerW: metricNumber(metrics, "load.power_w"),
            gridPowerW: metricNumber(metrics, "grid.power_w"),
            batteryPowerW: metricNumber(metrics, "battery.power_w"),
            updatedAt: new Date(device.updated_at).toISOString()
          };
        })
      );

      const totalSolar = deviceSummaries.reduce((sum, device) => sum + device.solarPowerW, 0);
      const totalLoad = deviceSummaries.reduce((sum, device) => sum + device.loadPowerW, 0);
      const totalGrid = deviceSummaries.reduce((sum, device) => sum + device.gridPowerW, 0);
      const totalBattery = deviceSummaries.reduce((sum, device) => sum + device.batteryPowerW, 0);
      const batterySoc = deviceSummaries.length > 0 ? deviceSummaries.reduce((sum, device) => sum + device.batterySocPct, 0) / deviceSummaries.length : 0;
      const alertsOpen = deviceSummaries.filter((device) => device.status !== "online").length;
      const charts = deviceSummaries[0] ? await fetchRecentSeries(deviceSummaries[0].deviceId, database) : [];

      return {
        site: {
          siteId: site.site_id,
          tenantId: site.tenant_id,
          name: site.name,
          timezone: site.timezone,
          status: alertsOpen > 0 ? "degraded" : "online",
          solarPowerW: totalSolar,
          loadPowerW: totalLoad,
          gridPowerW: totalGrid,
          batteryPowerW: totalBattery,
          batterySocPct: Math.round(batterySoc || 0),
          alertsOpen
        },
        devices: deviceSummaries,
        highlights: [
          { title: "PV Active", value: `${Math.round(totalSolar).toLocaleString()} W`, tone: "solar" },
          { title: "Battery Fleet", value: `${Math.round(batterySoc || 0)}% avg`, tone: "battery" },
          { title: "Grid Flow", value: `${Math.round(totalGrid).toLocaleString()} W`, tone: "grid" },
          { title: "Site Load", value: `${Math.round(totalLoad).toLocaleString()} W`, tone: "load" }
        ],
        charts
      };
    },

    async listSiteDevices(siteId: string) {
      const site = await fetchSite(siteId, database);

      if (!site) {
        return null;
      }

      const devices = await fetchDevicesForSite(siteId, database);

      return {
        siteId,
        devices: devices.map((device) => ({
          deviceId: device.device_id,
          label: device.display_name,
          profileKey: device.profile_key,
          status: device.status,
          updatedAt: new Date(device.updated_at).toISOString()
        }))
      };
    },

    async getDeviceState(deviceId: string): Promise<DeviceState | null> {
      const device = await fetchDevice(deviceId, database);

      if (!device) {
        return null;
      }

      const [metrics, controls] = await Promise.all([fetchMetrics(deviceId, database), fetchControls(deviceId, database)]);

      return {
        deviceId: device.device_id,
        siteId: device.site_id,
        profileKey: device.profile_key,
        displayName: device.display_name,
        status: device.status,
        updatedAt: new Date(device.updated_at).toISOString(),
        metrics,
        controls
      };
    },

    async getMetricSeries(deviceId: string, metricKey: string) {
      const device = await fetchDevice(deviceId, database);

      if (!device) {
        return null;
      }

      const series = await fetchRecentSeries(deviceId, database, metricKey);
      return series[0] ?? null;
    },

    async getHistoricalSeries(
      deviceId: string,
      keys: string[] | null,
      window: HistoryWindow,
      anchorDate: HistoryAnchorDate
    ): Promise<HistoryResponse | null> {
      const device = await fetchDevice(deviceId, database);

      if (!device) {
        return null;
      }

      if (window === "24h" || window === "7d") {
        const rollupSeries = await fetchRollupHistoricalSeries(deviceId, keys, window, anchorDate, database);

        if (rollupSeries.length > 0) {
          return {
            deviceId,
            window,
            anchorDate,
            resolution: HISTORY_RESOLUTION_LABEL[window],
            series: rollupSeries
          };
        }
      }

      const rawSeries = await fetchRawHistoricalSeries(deviceId, keys, window, anchorDate, database);

      if (rawSeries.length > 0) {
        return {
          deviceId,
          window,
          anchorDate,
          resolution: HISTORY_RESOLUTION_LABEL[window],
          series: rawSeries
        };
      }

      const seeded = await ensureHistoricalSeries(deviceId, keys, window, anchorDate, database);

      if (!seeded) {
        return null;
      }

      const series = await fetchHistoricalSeries(deviceId, keys, window, anchorDate, database);

      return {
        deviceId,
        window,
        anchorDate,
        resolution: HISTORY_RESOLUTION_LABEL[window],
        series
      };
    },

    async listCommands(deviceId: string) {
      const device = await fetchDevice(deviceId, database);

      if (!device) {
        return null;
      }

      const result = await database.pool.query<CommandRow>(
        `
          SELECT
            command_id,
            device_id,
            target_key,
            target_value_type,
            target_value_num,
            target_value_bool,
            target_value_text,
            reason,
            status,
            requested_at,
            completed_at
          FROM commands
          WHERE device_id = $1
          ORDER BY requested_at DESC
        `,
        [deviceId]
      );

      return {
        deviceId,
        commands: result.rows.map(toCommand)
      };
    },

    async ingestTelemetry(deviceId: string, input: TelemetryIngestInput): Promise<TelemetryIngestResult | null> {
      const device = await fetchDevice(deviceId, database);

      if (!device) {
        return null;
      }

      const updatedAt = new Date(input.sentAt).toISOString();
      let storedSeries = 0;

      for (const metric of input.metrics) {
        const kind = metric.kind ?? inferMetricKind(metric.value);
        const serialized = serializeValue(metric.value);
        const label = metric.label ?? formatMetricLabel(metric.key);
        const sampledAt = metric.sampledAt ?? updatedAt;

        await database.pool.query(
          `
            INSERT INTO device_metrics (
              device_id,
              metric_key,
              label,
              unit,
              kind,
              value_num,
              value_bool,
              value_text,
              quality,
              updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            ON CONFLICT (device_id, metric_key)
            DO UPDATE SET
              label = EXCLUDED.label,
              unit = EXCLUDED.unit,
              kind = EXCLUDED.kind,
              value_num = EXCLUDED.value_num,
              value_bool = EXCLUDED.value_bool,
              value_text = EXCLUDED.value_text,
              quality = EXCLUDED.quality,
              updated_at = EXCLUDED.updated_at
          `,
          [
            deviceId,
            metric.key,
            label,
            metric.unit ?? null,
            kind,
            serialized.valueNum,
            serialized.valueBool,
            serialized.valueText,
            metric.quality,
            sampledAt
          ]
        );

        await database.pool.query(
          `
            INSERT INTO telemetry_samples (
              device_id,
              metric_key,
              sample_time,
              value_num,
              value_bool,
              value_text,
              quality,
              message_id,
              seq,
              sample_window_ms
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            ON CONFLICT (device_id, metric_key, sample_time)
            DO UPDATE SET
              value_num = EXCLUDED.value_num,
              value_bool = EXCLUDED.value_bool,
              value_text = EXCLUDED.value_text,
              quality = EXCLUDED.quality,
              message_id = EXCLUDED.message_id,
              seq = EXCLUDED.seq,
              sample_window_ms = EXCLUDED.sample_window_ms
          `,
          [
            deviceId,
            metric.key,
            sampledAt,
            serialized.valueNum,
            serialized.valueBool,
            serialized.valueText,
            metric.quality,
            input.messageId ?? null,
            input.seq ?? null,
            input.sampleWindowMs ?? null
          ]
        );

        if (kind === "number" && serialized.valueNum !== null) {
          storedSeries += 1;

          await database.pool.query(
            `
              INSERT INTO metric_series (device_id, metric_key, label, category, unit)
              VALUES ($1, $2, $3, $4, $5)
              ON CONFLICT (device_id, metric_key)
              DO UPDATE SET
                label = EXCLUDED.label,
                category = EXCLUDED.category,
                unit = EXCLUDED.unit
            `,
            [deviceId, metric.key, label, inferMetricCategory(metric.key), metric.unit ?? null]
          );

          await database.pool.query(
            `
              INSERT INTO metric_recent_points (device_id, metric_key, point_time, value)
              VALUES ($1, $2, $3, $4)
              ON CONFLICT (device_id, metric_key, point_time)
              DO UPDATE SET value = EXCLUDED.value
            `,
            [deviceId, metric.key, sampledAt, serialized.valueNum]
          );

          await upsertNumericRollup(
            database,
            "telemetry_rollup_1m",
            deviceId,
            metric.key,
            toBucketTime(sampledAt, 1),
            serialized.valueNum,
            sampledAt
          );

          await upsertNumericRollup(
            database,
            "telemetry_rollup_15m",
            deviceId,
            metric.key,
            toBucketTime(sampledAt, 15),
            serialized.valueNum,
            sampledAt
          );

          const retentionCutoff = new Date(new Date(sampledAt).getTime() - RECENT_POINT_RETENTION_HOURS * 60 * 60 * 1000).toISOString();

          await database.pool.query(
            `
              DELETE FROM metric_recent_points
              WHERE device_id = $1
                AND metric_key = $2
                AND point_time < $3
            `,
            [deviceId, metric.key, retentionCutoff]
          );
        }
      }

      await database.pool.query(
        `
          UPDATE devices
          SET
            updated_at = $2,
            running_status = COALESCE(
              (
                SELECT value_text
                FROM device_metrics
                WHERE device_id = $1 AND metric_key = 'device.running_status'
              ),
              running_status
            )
          WHERE device_id = $1
        `,
        [deviceId, updatedAt]
      );

      return {
        deviceId,
        acceptedMetrics: input.metrics.length,
        storedSeries,
        updatedAt
      };
    },

    async listFirmwareReleases(profileKey?: string | null, channel?: string | null) {
      return fetchFirmwareReleases(database, profileKey, channel);
    },

    async createFirmwareRelease(input: CreateFirmwareReleaseInput) {
      const releaseId = `rel-${Date.now()}`;
      const createdAt = new Date().toISOString();

      await database.pool.query(
        `
          INSERT INTO firmware_releases (
            release_id,
            profile_key,
            version,
            artifact_url,
            checksum,
            notes,
            channel,
            mandatory,
            status,
            created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        `,
        [
          releaseId,
          input.profileKey,
          input.version,
          input.artifactUrl,
          input.checksum ?? null,
          input.notes,
          input.channel,
          input.mandatory,
          "active",
          createdAt
        ]
      );

      const [release] = await fetchFirmwareReleases(database, input.profileKey, input.channel);
      return release?.releaseId === releaseId
        ? release
        : ({
            releaseId,
            profileKey: input.profileKey,
            version: input.version,
            artifactUrl: input.artifactUrl,
            checksum: input.checksum ?? null,
            notes: input.notes,
            channel: input.channel,
            mandatory: input.mandatory,
            status: "active",
            createdAt
          } satisfies FirmwareRelease);
    },

    async getDeviceOtaSummary(deviceId: string): Promise<OtaDeviceSummary | null> {
      const device = await fetchDevice(deviceId, database);
      if (!device) {
        return null;
      }

      const [releases, deployments] = await Promise.all([
        fetchFirmwareReleases(database, device.profile_key, device.ota_channel),
        fetchDeviceOtaDeployments(deviceId, database)
      ]);

      return {
        deviceId,
        currentVersion: device.firmware_version,
        channel: device.ota_channel,
        releases,
        deployments
      };
    },

    async assignOtaRelease(deviceId: string, input: AssignOtaReleaseInput) {
      const device = await fetchDevice(deviceId, database);
      if (!device) {
        return null;
      }

      const releaseResult = await database.pool.query<FirmwareReleaseRow>(
        `
          SELECT
            release_id,
            profile_key,
            version,
            artifact_url,
            checksum,
            notes,
            channel,
            mandatory,
            status,
            created_at
          FROM firmware_releases
          WHERE release_id = $1
        `,
        [input.releaseId]
      );

      const release = releaseResult.rows[0];
      if (!release) {
        throw new Error(`Unknown firmware release: ${input.releaseId}`);
      }

      const deploymentId = `dep-${Date.now()}`;
      const requestedAt = new Date().toISOString();

      await database.pool.query(
        `
          INSERT INTO ota_deployments (
            deployment_id,
            device_id,
            release_id,
            status,
            requested_at,
            started_at,
            completed_at,
            last_error
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `,
        [deploymentId, deviceId, input.releaseId, "queued", requestedAt, null, null, null]
      );

      return {
        deploymentId,
        deviceId,
        releaseId: input.releaseId,
        targetVersion: release.version,
        status: "queued",
        requestedAt,
        startedAt: null,
        completedAt: null,
        lastError: null
      } satisfies OtaDeployment;
    },

    async getLatestOtaAssignment(deviceId: string): Promise<OtaAssignment | null> {
      const device = await fetchDevice(deviceId, database);
      if (!device) {
        return null;
      }

      const assignment = await fetchLatestOtaAssignment(deviceId, database);
      if (!assignment) {
        return null;
      }

      return {
        deviceId,
        currentVersion: device.firmware_version,
        deployment: assignment.deployment,
        release: assignment.release
      };
    },

    async reportOtaStatus(deviceId: string, input: OtaStatusReportInput) {
      const device = await fetchDevice(deviceId, database);
      if (!device) {
        return null;
      }

      const timestamp = new Date().toISOString();
      const startedAt = input.status === "installing" ? timestamp : null;
      const completedAt = input.status === "succeeded" || input.status === "failed" || input.status === "cancelled" ? timestamp : null;

      await database.pool.query(
        `
          UPDATE ota_deployments
          SET
            status = $3,
            started_at = COALESCE($4, started_at),
            completed_at = COALESCE($5, completed_at),
            last_error = $6
          WHERE deployment_id = $1 AND device_id = $2
        `,
        [input.deploymentId, deviceId, input.status, startedAt, completedAt, input.message ?? null]
      );

      if (input.currentVersion) {
        await database.pool.query(
          `
            UPDATE devices
            SET firmware_version = $2, updated_at = $3
            WHERE device_id = $1
          `,
          [deviceId, input.currentVersion, timestamp]
        );
      }

      const summary = await fetchDeviceOtaDeployments(deviceId, database);
      return summary.find((deployment) => deployment.deploymentId === input.deploymentId) ?? null;
    },

    async createCommand(deviceId: string, input: CreateCommandInput) {
      const device = await fetchDevice(deviceId, database);

      if (!device) {
        return null;
      }

      const controlResult = await database.pool.query<ControlRow>(
        `
          SELECT
            device_id,
            control_key,
            label,
            description,
            input_kind,
            current_value_type,
            current_value_num,
            current_value_bool,
            current_value_text,
            options_json
          FROM device_controls
          WHERE device_id = $1 AND control_key = $2
        `,
        [deviceId, input.targetKey]
      );

      const control = controlResult.rows[0];

      if (!control) {
        throw new Error(`Unsupported control key: ${input.targetKey}`);
      }

      const serialized = serializeValue(input.targetValue);
      const timestamp = new Date().toISOString();
      const commandId = `cmd-${Date.now()}`;

      await database.pool.query(
        `
          UPDATE device_controls
          SET
            current_value_type = $3,
            current_value_num = $4,
            current_value_bool = $5,
            current_value_text = $6
          WHERE device_id = $1 AND control_key = $2
        `,
        [deviceId, input.targetKey, serialized.valueType, serialized.valueNum, serialized.valueBool, serialized.valueText]
      );

      await database.pool.query("UPDATE devices SET updated_at = $2 WHERE device_id = $1", [deviceId, timestamp]);

      if (input.targetKey === "work_mode.system") {
        await database.pool.query(
          `
            UPDATE device_metrics
            SET
              value_text = $3,
              updated_at = $4
            WHERE device_id = $1 AND metric_key = $2
          `,
          [deviceId, "device.running_status", "normal", timestamp]
        );
      }

      await database.pool.query(
        `
          INSERT INTO commands (
            command_id,
            device_id,
            target_key,
            target_value_type,
            target_value_num,
            target_value_bool,
            target_value_text,
            reason,
            status,
            requested_at,
            completed_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        `,
        [
          commandId,
          deviceId,
          input.targetKey,
          serialized.valueType,
          serialized.valueNum,
          serialized.valueBool,
          serialized.valueText,
          input.reason,
          "applied",
          timestamp,
          timestamp
        ]
      );

      return {
        commandId,
        deviceId,
        targetKey: input.targetKey,
        targetValue: input.targetValue,
        reason: input.reason,
        status: "applied",
        requestedAt: timestamp,
        completedAt: timestamp
      } satisfies Command;
    }
  };
}
