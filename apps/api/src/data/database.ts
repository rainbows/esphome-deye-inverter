import { Pool } from "pg";
import { newDb } from "pg-mem";

export type DatabaseMode = "postgres" | "memory";

export type QueryResultRow = Record<string, unknown>;

export type Queryable = {
  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[]
  ): Promise<{ rows: Row[] }>;
  end(): Promise<void>;
};

export type Database = {
  mode: DatabaseMode;
  pool: Queryable;
  close(): Promise<void>;
};

export type DatabaseOptions = {
  mode?: DatabaseMode;
  connectionString?: string;
};

export const DEFAULT_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:5432/deye_platform";

type Migration = {
  version: string;
  statements: string[];
};

const MIGRATIONS: Migration[] = [
  {
    version: "001_core_tables",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS sites (
      site_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      timezone TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS devices (
      device_id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL REFERENCES sites(site_id) ON DELETE CASCADE,
      profile_key TEXT NOT NULL,
      display_name TEXT NOT NULL,
      running_status TEXT NOT NULL,
      status TEXT NOT NULL,
      firmware_version TEXT NOT NULL DEFAULT '0.1.0-dev',
      ota_channel TEXT NOT NULL DEFAULT 'stable',
      updated_at TIMESTAMPTZ NOT NULL
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS device_metrics (
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      metric_key TEXT NOT NULL,
      label TEXT NOT NULL,
      unit TEXT,
      kind TEXT NOT NULL,
      value_num DOUBLE PRECISION,
      value_bool BOOLEAN,
      value_text TEXT,
      quality TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (device_id, metric_key)
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS device_controls (
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      control_key TEXT NOT NULL,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      input_kind TEXT NOT NULL,
      current_value_type TEXT NOT NULL,
      current_value_num DOUBLE PRECISION,
      current_value_bool BOOLEAN,
      current_value_text TEXT,
      options_json TEXT,
      PRIMARY KEY (device_id, control_key)
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS metric_series (
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      metric_key TEXT NOT NULL,
      label TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT,
      PRIMARY KEY (device_id, metric_key)
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS metric_recent_points (
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      metric_key TEXT NOT NULL,
      point_time TIMESTAMPTZ NOT NULL,
      value DOUBLE PRECISION NOT NULL,
      PRIMARY KEY (device_id, metric_key, point_time)
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS metric_history_points (
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      metric_key TEXT NOT NULL,
      window_key TEXT NOT NULL,
      anchor_date DATE NOT NULL,
      point_time TIMESTAMPTZ NOT NULL,
      value DOUBLE PRECISION NOT NULL,
      PRIMARY KEY (device_id, metric_key, window_key, anchor_date, point_time)
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS commands (
      command_id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      target_key TEXT NOT NULL,
      target_value_type TEXT NOT NULL,
      target_value_num DOUBLE PRECISION,
      target_value_bool BOOLEAN,
      target_value_text TEXT,
      reason TEXT NOT NULL,
      status TEXT NOT NULL,
      requested_at TIMESTAMPTZ NOT NULL,
      completed_at TIMESTAMPTZ
    );
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_devices_site ON devices (site_id, updated_at DESC);
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_history_lookup
      ON metric_history_points (device_id, window_key, anchor_date, metric_key, point_time);
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_recent_lookup
      ON metric_recent_points (device_id, metric_key, point_time);
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_commands_device
      ON commands (device_id, requested_at DESC);
  `
    ]
  },
  {
    version: "002_telemetry_samples",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS telemetry_samples (
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      metric_key TEXT NOT NULL,
      sample_time TIMESTAMPTZ NOT NULL,
      value_num DOUBLE PRECISION,
      value_bool BOOLEAN,
      value_text TEXT,
      quality TEXT NOT NULL DEFAULT 'good',
      message_id TEXT,
      seq INTEGER,
      sample_window_ms INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (device_id, metric_key, sample_time)
    );
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_telemetry_samples_device_metric_time
      ON telemetry_samples (device_id, metric_key, sample_time DESC);
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_telemetry_samples_device_time
      ON telemetry_samples (device_id, sample_time DESC);
  `
    ]
  },
  {
    version: "003_telemetry_rollups",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS telemetry_rollup_1m (
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      metric_key TEXT NOT NULL,
      bucket_time TIMESTAMPTZ NOT NULL,
      min_num DOUBLE PRECISION NOT NULL,
      max_num DOUBLE PRECISION NOT NULL,
      sum_num DOUBLE PRECISION NOT NULL,
      last_num DOUBLE PRECISION NOT NULL,
      sample_count INTEGER NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (device_id, metric_key, bucket_time)
    );
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_telemetry_rollup_1m_device_metric_time
      ON telemetry_rollup_1m (device_id, metric_key, bucket_time DESC);
  `,
      `
    CREATE TABLE IF NOT EXISTS telemetry_rollup_15m (
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      metric_key TEXT NOT NULL,
      bucket_time TIMESTAMPTZ NOT NULL,
      min_num DOUBLE PRECISION NOT NULL,
      max_num DOUBLE PRECISION NOT NULL,
      sum_num DOUBLE PRECISION NOT NULL,
      last_num DOUBLE PRECISION NOT NULL,
      sample_count INTEGER NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (device_id, metric_key, bucket_time)
    );
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_telemetry_rollup_15m_device_metric_time
      ON telemetry_rollup_15m (device_id, metric_key, bucket_time DESC);
  `
    ]
  },
  {
    version: "004_ota_management",
    statements: [
      `
    ALTER TABLE devices ADD COLUMN IF NOT EXISTS firmware_version TEXT NOT NULL DEFAULT '0.1.0-dev';
  `,
      `
    ALTER TABLE devices ADD COLUMN IF NOT EXISTS ota_channel TEXT NOT NULL DEFAULT 'stable';
  `,
      `
    CREATE TABLE IF NOT EXISTS firmware_releases (
      release_id TEXT PRIMARY KEY,
      profile_key TEXT NOT NULL,
      version TEXT NOT NULL,
      artifact_url TEXT NOT NULL,
      checksum TEXT,
      notes TEXT NOT NULL,
      channel TEXT NOT NULL,
      mandatory BOOLEAN NOT NULL DEFAULT false,
      status TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS ota_deployments (
      deployment_id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      release_id TEXT NOT NULL REFERENCES firmware_releases(release_id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      requested_at TIMESTAMPTZ NOT NULL,
      started_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      last_error TEXT
    );
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_firmware_releases_profile_channel
      ON firmware_releases (profile_key, channel, created_at DESC);
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_ota_deployments_device_requested
      ON ota_deployments (device_id, requested_at DESC);
  `
    ]
  },
  {
    version: "005_auth_admin",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS tenants (
      tenant_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `,
      `
    INSERT INTO tenants (tenant_id, name)
    SELECT DISTINCT tenant_id, tenant_id
    FROM sites
    WHERE tenant_id IS NOT NULL
      AND tenant_id NOT IN (SELECT tenant_id FROM tenants)
  `,
      `
    ALTER TABLE sites
      ADD CONSTRAINT fk_sites_tenant
      FOREIGN KEY (tenant_id)
      REFERENCES tenants(tenant_id)
      ON DELETE CASCADE;
  `,
      `
    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS auth_accounts (
      account_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      provider_subject TEXT NOT NULL,
      password_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (provider, provider_subject)
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS user_memberships (
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, tenant_id)
    );
  `,
      `
    CREATE TABLE IF NOT EXISTS auth_sessions (
      session_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user
      ON auth_sessions (user_id, expires_at DESC);
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_sites_tenant
      ON sites (tenant_id, created_at DESC);
  `
    ]
  },
  {
    version: "006_device_claims",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS device_claims (
      claim_id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL UNIQUE,
      tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
      site_id TEXT NOT NULL REFERENCES sites(site_id) ON DELETE CASCADE,
      profile_key TEXT NOT NULL,
      display_name TEXT NOT NULL,
      claim_code TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      created_by_user_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      claimed_at TIMESTAMPTZ
    );
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_device_claims_site_created
      ON device_claims (site_id, created_at DESC);
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_device_claims_status
      ON device_claims (status, created_at DESC);
  `
    ]
  },
  {
    version: "007_device_claim_lifecycle",
    statements: [
      `
    ALTER TABLE device_claims
      ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
  `,
      `
    ALTER TABLE device_claims
      ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
  `,
      `
    UPDATE device_claims
    SET expires_at = COALESCE(expires_at, created_at + INTERVAL '72 hours')
    WHERE expires_at IS NULL;
  `,
      `
    CREATE INDEX IF NOT EXISTS idx_device_claims_expires
      ON device_claims (status, expires_at ASC);
  `
    ]
  }
];

async function runMigrations(pool: Queryable) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);

  const appliedResult = await pool.query<{ version: string }>("SELECT version FROM schema_migrations ORDER BY version ASC");
  const applied = new Set(appliedResult.rows.map((row) => row.version));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) {
      continue;
    }

    for (const statement of migration.statements) {
      await pool.query(statement);
    }

    await pool.query("INSERT INTO schema_migrations (version) VALUES ($1)", [migration.version]);
  }
}

export async function createDatabase(options: DatabaseOptions = {}): Promise<Database> {
  const mode = options.mode ?? "postgres";

  if (mode === "memory") {
    const database = newDb({ autoCreateForeignKeyIndices: true });
    const adapter = database.adapters.createPg();
    const pool = new adapter.Pool();

    await runMigrations(pool);

    return {
      mode,
      pool,
      close: async () => {
        await pool.end();
      }
    };
  }

  const pool = new Pool({
    connectionString: options.connectionString ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL
  });

  await runMigrations(pool);

  return {
    mode,
    pool,
    close: async () => {
      await pool.end();
    }
  };
}
