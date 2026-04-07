CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  plan_code TEXT NOT NULL DEFAULT 'starter',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email CITEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tenant_memberships (
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE TABLE sites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  country_code TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE site_memberships (
  site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, user_id)
);

CREATE TABLE device_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_key TEXT NOT NULL UNIQUE,
  vendor TEXT NOT NULL,
  model_family TEXT NOT NULL,
  profile_version TEXT NOT NULL,
  schema_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES device_profiles(id),
  serial_no TEXT NOT NULL UNIQUE,
  hardware_rev TEXT NOT NULL,
  firmware_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'provisioning',
  claimed_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX devices_site_idx ON devices (site_id, status, last_seen_at DESC);
CREATE INDEX devices_tenant_idx ON devices (tenant_id, status, last_seen_at DESC);

CREATE TABLE assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
  asset_type TEXT NOT NULL,
  vendor TEXT,
  model TEXT,
  modbus_address INTEGER,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE firmware_releases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES device_profiles(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  artifact_url TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  signature TEXT NOT NULL,
  mandatory BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (profile_id, version)
);

CREATE TABLE firmware_rollouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firmware_release_id UUID NOT NULL REFERENCES firmware_releases(id) ON DELETE CASCADE,
  scope_type TEXT NOT NULL,
  scope_id UUID NOT NULL,
  phase_code TEXT NOT NULL DEFAULT 'draft',
  status TEXT NOT NULL DEFAULT 'pending',
  created_by UUID REFERENCES users(id),
  started_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE firmware_installations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firmware_rollout_id UUID REFERENCES firmware_rollouts(id) ON DELETE SET NULL,
  firmware_release_id UUID NOT NULL REFERENCES firmware_releases(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (firmware_release_id, device_id)
);

CREATE TABLE telemetry_raw (
  time TIMESTAMPTZ NOT NULL,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  metric_key TEXT NOT NULL,
  value_num DOUBLE PRECISION,
  value_text TEXT,
  value_bool BOOLEAN,
  quality TEXT NOT NULL DEFAULT 'good',
  seq BIGINT,
  message_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (time, device_id, metric_key)
);

SELECT create_hypertable('telemetry_raw', by_range('time'), if_not_exists => TRUE);
CREATE INDEX telemetry_raw_device_metric_time_idx ON telemetry_raw (device_id, metric_key, time DESC);
CREATE INDEX telemetry_raw_device_time_idx ON telemetry_raw (device_id, time DESC);

CREATE TABLE telemetry_1m (
  bucket TIMESTAMPTZ NOT NULL,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  metric_key TEXT NOT NULL,
  min_num DOUBLE PRECISION,
  max_num DOUBLE PRECISION,
  avg_num DOUBLE PRECISION,
  sum_num DOUBLE PRECISION,
  last_num DOUBLE PRECISION,
  last_text TEXT,
  last_bool BOOLEAN,
  sample_count INTEGER NOT NULL DEFAULT 0,
  quality TEXT NOT NULL DEFAULT 'good',
  PRIMARY KEY (bucket, device_id, metric_key)
);

SELECT create_hypertable('telemetry_1m', by_range('bucket'), if_not_exists => TRUE);
CREATE INDEX telemetry_1m_device_metric_bucket_idx ON telemetry_1m (device_id, metric_key, bucket DESC);

CREATE TABLE telemetry_15m (
  bucket TIMESTAMPTZ NOT NULL,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  metric_key TEXT NOT NULL,
  min_num DOUBLE PRECISION,
  max_num DOUBLE PRECISION,
  avg_num DOUBLE PRECISION,
  sum_num DOUBLE PRECISION,
  last_num DOUBLE PRECISION,
  last_text TEXT,
  last_bool BOOLEAN,
  sample_count INTEGER NOT NULL DEFAULT 0,
  quality TEXT NOT NULL DEFAULT 'good',
  PRIMARY KEY (bucket, device_id, metric_key)
);

SELECT create_hypertable('telemetry_15m', by_range('bucket'), if_not_exists => TRUE);
CREATE INDEX telemetry_15m_device_metric_bucket_idx ON telemetry_15m (device_id, metric_key, bucket DESC);

CREATE TABLE device_last_state (
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  metric_key TEXT NOT NULL,
  value_num DOUBLE PRECISION,
  value_text TEXT,
  value_bool BOOLEAN,
  quality TEXT NOT NULL DEFAULT 'good',
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (device_id, metric_key)
);

CREATE INDEX device_last_state_updated_idx ON device_last_state (device_id, updated_at DESC);

CREATE TABLE commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  requested_by UUID REFERENCES users(id),
  kind TEXT NOT NULL,
  target_key TEXT NOT NULL,
  target_value_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  reason TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX commands_device_status_idx ON commands (device_id, status, created_at DESC);
CREATE INDEX commands_tenant_created_idx ON commands (tenant_id, created_at DESC);

CREATE TABLE command_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  command_id UUID NOT NULL REFERENCES commands(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX command_events_command_created_idx ON command_events (command_id, created_at DESC);

CREATE TABLE alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  rule_key TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  title TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX alerts_device_status_idx ON alerts (device_id, status, opened_at DESC);
CREATE INDEX alerts_site_status_idx ON alerts (site_id, status, opened_at DESC);

CREATE TABLE alert_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX alert_events_alert_created_idx ON alert_events (alert_id, created_at DESC);

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type TEXT NOT NULL,
  actor_id UUID,
  tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  resource_type TEXT NOT NULL,
  resource_id UUID,
  action TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_logs_tenant_created_idx ON audit_logs (tenant_id, created_at DESC);

SELECT add_retention_policy('telemetry_raw', INTERVAL '90 days', if_not_exists => TRUE);
SELECT add_compression_policy('telemetry_raw', INTERVAL '7 days', if_not_exists => TRUE);
ALTER TABLE telemetry_raw SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'device_id,metric_key'
);

SELECT add_retention_policy('telemetry_1m', INTERVAL '24 months', if_not_exists => TRUE);
SELECT add_compression_policy('telemetry_1m', INTERVAL '14 days', if_not_exists => TRUE);
ALTER TABLE telemetry_1m SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'device_id,metric_key'
);

SELECT add_retention_policy('telemetry_15m', INTERVAL '5 years', if_not_exists => TRUE);
SELECT add_compression_policy('telemetry_15m', INTERVAL '30 days', if_not_exists => TRUE);
ALTER TABLE telemetry_15m SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'device_id,metric_key'
);
